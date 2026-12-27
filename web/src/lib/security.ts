import { NextResponse } from "next/server";
import { ZodError, type ZodSchema } from "zod";
import { getAppOrigin } from "./env";
import { isUuid } from "./supabase";

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function jsonOk<T>(data: T, status = 200): NextResponse<T> {
  return NextResponse.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
    },
  });
}

export function jsonError(err: unknown, fallbackMessage = "An unexpected error occurred."): NextResponse {
  if (err instanceof HttpError) {
    return NextResponse.json(
      {
        error: err.message,
        code: err.code,
        ...(err.details !== undefined ? { details: err.details } : {}),
      },
      {
        status: err.status,
        headers: {
          "Cache-Control": "no-store",
        },
      },
    );
  }

  if (err instanceof ZodError) {
    return NextResponse.json(
      {
        error: "Validation failed.",
        code: "VALIDATION_ERROR",
        details: err.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
      {
        status: 400,
        headers: {
          "Cache-Control": "no-store",
        },
      },
    );
  }

  // Log only safe error metadata on unexpected failures; never leak secrets/stacks to clients.
  const name = err instanceof Error ? err.name : typeof err;
  const safeCode =
    err instanceof Error && /^[A-Z0-9_:-]{2,80}$/.test(err.message) ? err.message : null;
  console.error(safeCode ? `[api] unexpected error (${name}: ${safeCode})` : `[api] unexpected error (${name})`);
  return NextResponse.json(
    {
      error: fallbackMessage,
      code: "INTERNAL_ERROR",
    },
    {
      status: 500,
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}

/**
 * CSRF Origin guard for state-changing requests (POST/PUT/PATCH/DELETE).
 * Requires exact match against `new URL(APP_URL).origin`.
 */
export function assertSameOrigin(request: Request): void {
  let allowedOrigin: string;
  try {
    allowedOrigin = getAppOrigin();
  } catch {
    throw new HttpError(500, "CONFIG_ERROR", "Server origin configuration is missing.");
  }

  const originHeader = request.headers.get("origin");
  if (originHeader !== null) {
    if (originHeader !== allowedOrigin) {
      throw new HttpError(403, "CSRF_ORIGIN_MISMATCH", "Cross-origin request rejected.");
    }
    return;
  }

  const refererHeader = request.headers.get("referer");
  if (refererHeader) {
    try {
      const refererOrigin = new URL(refererHeader).origin;
      if (refererOrigin === allowedOrigin) {
        return;
      }
    } catch {
      // Fall through to rejection below.
    }
    throw new HttpError(403, "CSRF_REFERER_MISMATCH", "Cross-origin request rejected.");
  }

  throw new HttpError(403, "CSRF_ORIGIN_REQUIRED", "Missing Origin header.");
}

/**
 * Restricts redirect targets to safe relative portal paths (prevents open redirects).
 */
export function sanitizeNextPath(raw: string | null | undefined, fallback = "/apply"): string {
  if (!raw || typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/")) return fallback;
  if (trimmed.startsWith("//") || trimmed.startsWith("/\\")) return fallback;
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return fallback;

  try {
    const parsed = new URL(trimmed, "https://portal.invalid");
    if (parsed.origin !== "https://portal.invalid") return fallback;
    const pathname = parsed.pathname;
    const allowed =
      pathname === "/" ||
      pathname === "/apply" ||
      pathname.startsWith("/apply/") ||
      pathname === "/roles" ||
      pathname.startsWith("/roles/") ||
      pathname === "/rules" ||
      pathname.startsWith("/rules/") ||
      pathname === "/roster" ||
      pathname.startsWith("/roster/") ||
      pathname === "/loa" ||
      pathname.startsWith("/loa/") ||
      pathname === "/staff" ||
      pathname.startsWith("/staff/");
    if (!allowed) return fallback;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}

export function getClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first && first.length <= 64) return first;
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp && realIp.length <= 64) return realIp;
  return "unknown";
}

export function parseUuidParam(raw: string, label = "ID"): string {
  if (!isUuid(raw)) {
    throw new HttpError(400, "INVALID_ID", `${label} must be a valid UUID.`);
  }
  return raw;
}

/**
 * Parses and validates a JSON request body with a hard byte-size limit.
 */
export async function parseJsonBody<T>(
  request: Request,
  schema: ZodSchema<T>,
  maxBytes = 32_768,
): Promise<T> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    throw new HttpError(415, "UNSUPPORTED_MEDIA_TYPE", "Expected application/json request body.");
  }

  const contentLength = request.headers.get("content-length");
  if (contentLength) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new HttpError(413, "PAYLOAD_TOO_LARGE", "Request body exceeds allowed size.");
    }
  }

  const rawText = await request.text();
  if (Buffer.byteLength(rawText, "utf8") > maxBytes) {
    throw new HttpError(413, "PAYLOAD_TOO_LARGE", "Request body exceeds allowed size.");
  }

  let parsedJson: unknown;
  try {
    parsedJson = rawText.length > 0 ? JSON.parse(rawText) : {};
  } catch {
    throw new HttpError(400, "INVALID_JSON", "Malformed JSON request body.");
  }

  const result = schema.safeParse(parsedJson);
  if (!result.success) {
    throw result.error;
  }
  return result.data;
}

// Best-effort in-memory sliding-window limiter (per serverless isolate).
// Protects against accidental bursts/double-clicks; not a substitute for global WAF limits.
const MAX_RATE_BUCKETS = 5_000;
const rateBuckets = new Map<string, number[]>();

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSec: number;
}

export function checkRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number,
): RateLimitResult {
  const now = Date.now();
  const cutoff = now - windowMs;

  if (rateBuckets.size > MAX_RATE_BUCKETS) {
    for (const [bucketKey, timestamps] of rateBuckets.entries()) {
      const fresh = timestamps.filter((ts) => ts > cutoff);
      if (fresh.length === 0) {
        rateBuckets.delete(bucketKey);
      } else {
        rateBuckets.set(bucketKey, fresh);
      }
    }
    if (rateBuckets.size > MAX_RATE_BUCKETS) {
      rateBuckets.clear();
    }
  }

  const existing = rateBuckets.get(key) ?? [];
  const active = existing.filter((ts) => ts > cutoff);

  if (active.length >= maxRequests) {
    const oldest = active[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    rateBuckets.set(key, active);
    return { allowed: false, retryAfterSec };
  }

  active.push(now);
  rateBuckets.set(key, active);
  return { allowed: true, retryAfterSec: 0 };
}

export function enforceRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number,
  message = "Too many requests. Please slow down and try again.",
): void {
  const result = checkRateLimit(key, maxRequests, windowMs);
  if (!result.allowed) {
    throw new HttpError(429, "RATE_LIMITED", message, {
      retryAfterSec: result.retryAfterSec,
    });
  }
}
