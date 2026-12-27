import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import { decryptJson, encryptJson, verifyOAuthState } from "./crypto";
import {
  buildDiscordAvatarUrl,
  evaluateFactionRole,
  evaluateStaffRoles,
  fetchGuildMember,
} from "./discord";
import { getEnv, isSecureAppUrl } from "./env";
import { HttpError } from "./security";
import type { SessionUser } from "./types";

export const SESSION_COOKIE_NAME = "fp_session";
export const OAUTH_STATE_COOKIE_NAME = "fp_oauth_state";
export const ROLE_CACHE_TTL_MS = 180_000; // 3 minutes for read-only routes
const FORCE_REFRESH_MIN_GAP_MS = 30_000; // Avoid Discord 429 storms on rapid back-to-back staff actions
const TRANSIENT_FALLBACK_MAX_AGE_MS = 10 * 60_000; // Only honor recent encrypted session on 429/5xx (never 401/404)
const SESSION_MAX_TTL_SEC = 24 * 60 * 60; // 24 hours
const OAUTH_STATE_TTL_SEC = 10 * 60; // 10 minutes

const inFlightRoleRefreshes = new Map<
  string,
  Promise<
    | { ok: true; session: EncryptedSessionPayload; degraded?: boolean }
    | { ok: false; status: 401 | 503; code: string; message: string }
  >
>();

export interface EncryptedSessionPayload {
  userId: string;
  username: string;
  globalName: string | null;
  avatar: string | null;
  accessToken: string;
  isGuildMember: boolean;
  isStaff: boolean;
  hasFactionRole?: boolean;
  rolesCheckedAt: number;
  exp: number;
}

function parseCookieHeader(header: string | null, name: string): string | null {
  if (!header) return null;
  const pairs = header.split(";");
  for (const pair of pairs) {
    const idx = pair.indexOf("=");
    if (idx <= 0) continue;
    const key = pair.slice(0, idx).trim();
    if (key !== name) continue;
    const rawValue = pair.slice(idx + 1).trim();
    try {
      return decodeURIComponent(rawValue);
    } catch {
      return rawValue;
    }
  }
  return null;
}

function isValidSessionPayload(value: unknown): value is EncryptedSessionPayload {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<EncryptedSessionPayload>;
  return (
    typeof candidate.userId === "string" &&
    candidate.userId.length > 0 &&
    typeof candidate.username === "string" &&
    candidate.username.length > 0 &&
    (candidate.globalName === null || typeof candidate.globalName === "string") &&
    (candidate.avatar === null || typeof candidate.avatar === "string") &&
    typeof candidate.accessToken === "string" &&
    candidate.accessToken.length > 0 &&
    typeof candidate.isGuildMember === "boolean" &&
    typeof candidate.isStaff === "boolean" &&
    (candidate.hasFactionRole === undefined || typeof candidate.hasFactionRole === "boolean") &&
    typeof candidate.rolesCheckedAt === "number" &&
    Number.isFinite(candidate.rolesCheckedAt) &&
    typeof candidate.exp === "number" &&
    Number.isFinite(candidate.exp) &&
    candidate.exp > Date.now()
  );
}

export function createSessionPayload(input: {
  userId: string;
  username: string;
  globalName: string | null;
  avatar: string | null;
  accessToken: string;
  tokenExpiresInSec: number;
  isGuildMember: boolean;
  isStaff: boolean;
  hasFactionRole: boolean;
}): EncryptedSessionPayload {
  const now = Date.now();
  const cappedTtlSec = Math.max(
    300,
    Math.min(SESSION_MAX_TTL_SEC, Math.floor(input.tokenExpiresInSec - 60)),
  );
  return {
    userId: input.userId,
    username: input.username,
    globalName: input.globalName,
    avatar: input.avatar,
    accessToken: input.accessToken,
    isGuildMember: input.isGuildMember,
    isStaff: input.isStaff,
    hasFactionRole: input.hasFactionRole,
    rolesCheckedAt: now,
    exp: now + cappedTtlSec * 1000,
  };
}

export function setSessionCookie(response: NextResponse, payload: EncryptedSessionPayload): void {
  const env = getEnv();
  const encrypted = encryptJson(payload, env.SESSION_SECRET);
  const maxAgeSec = Math.max(0, Math.floor((payload.exp - Date.now()) / 1000));
  response.cookies.set(SESSION_COOKIE_NAME, encrypted, {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecureAppUrl(),
    path: "/",
    maxAge: maxAgeSec,
  });
}

export function clearSessionCookie(response: NextResponse): void {
  response.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecureAppUrl(),
    path: "/",
    maxAge: 0,
  });
}

export function setOAuthStateCookie(response: NextResponse, signedState: string): void {
  response.cookies.set(OAUTH_STATE_COOKIE_NAME, signedState, {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecureAppUrl(),
    path: "/api/auth/callback/discord",
    maxAge: OAUTH_STATE_TTL_SEC,
  });
}

export function clearOAuthStateCookie(response: NextResponse): void {
  response.cookies.set(OAUTH_STATE_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecureAppUrl(),
    path: "/api/auth/callback/discord",
    maxAge: 0,
  });
}

export function readOAuthStateFromRequest(request: Request): {
  raw: string | null;
  verified: { nonce: string; next: string; exp: number } | null;
} {
  const raw = parseCookieHeader(request.headers.get("cookie"), OAUTH_STATE_COOKIE_NAME);
  if (!raw) return { raw: null, verified: null };
  const verified = verifyOAuthState(raw, getEnv().SESSION_SECRET);
  return { raw, verified };
}

export function getOAuthStateTtlMs(): number {
  return OAUTH_STATE_TTL_SEC * 1000;
}

/**
 * Reads and decrypts the session cookie. Works with a Web `Request` (Route Handlers)
 * or without arguments (Server Components). Returns `null` if missing/invalid/expired.
 */
export async function readSession(request?: Request): Promise<EncryptedSessionPayload | null> {
  let rawCookie: string | null;
  if (request) {
    rawCookie = parseCookieHeader(request.headers.get("cookie"), SESSION_COOKIE_NAME);
  } else {
    const cookieStore = await cookies();
    rawCookie = cookieStore.get(SESSION_COOKIE_NAME)?.value ?? null;
  }
  if (!rawCookie) return null;

  let secret: string;
  try {
    secret = getEnv().SESSION_SECRET;
  } catch {
    return null;
  }

  const decrypted = decryptJson<unknown>(rawCookie, secret);
  if (!isValidSessionPayload(decrypted)) return null;
  return decrypted;
}

/**
 * Converts an encrypted session payload to a safe client-facing object.
 * NEVER exposes `accessToken`.
 */
export function toSessionUser(payload: EncryptedSessionPayload): SessionUser {
  return {
    userId: payload.userId,
    username: payload.username,
    globalName: payload.globalName,
    avatar: payload.avatar,
    avatarUrl: buildDiscordAvatarUrl(payload.userId, payload.avatar),
    isGuildMember: payload.isGuildMember,
    isStaff: payload.isStaff,
    hasFactionRole: Boolean(payload.hasFactionRole),
    rolesCheckedAt: payload.rolesCheckedAt,
    expiresAt: payload.exp,
  };
}

export function isRoleCacheStale(payload: EncryptedSessionPayload): boolean {
  return Date.now() - payload.rolesCheckedAt > ROLE_CACHE_TTL_MS;
}

export async function refreshSessionRoles(
  payload: EncryptedSessionPayload,
): Promise<
  | { ok: true; session: EncryptedSessionPayload; degraded?: boolean }
  | { ok: false; status: 401 | 503; code: string; message: string }
> {
  // Coalesce concurrent refreshes per user within the same isolate so simultaneous page fetches
  // (e.g. badge + queue + metrics) hit Discord once instead of tripping 429 rate limits.
  const existing = inFlightRoleRefreshes.get(payload.userId);
  if (existing) {
    return existing;
  }

  const promise = (async () => {
    const memberRes = await fetchGuildMember(payload.accessToken);
    if (!memberRes.ok) {
      if (memberRes.status === 401) {
        return {
          ok: false as const,
          status: 401 as const,
          code: "DISCORD_TOKEN_EXPIRED",
          message: "Your Discord session expired. Please sign in again.",
        };
      }

      // On transient Discord 429/5xx/timeout, fall back only to a recently verified encrypted
      // session cookie without extending rolesCheckedAt. Still fails closed on >10m stale sessions.
      const sessionAgeMs = Date.now() - payload.rolesCheckedAt;
      if (memberRes.retryable && sessionAgeMs >= 0 && sessionAgeMs <= TRANSIENT_FALLBACK_MAX_AGE_MS) {
        console.warn(`[auth] Discord transient failure (status=${memberRes.status}); using recent verified session (age=${Math.round(sessionAgeMs / 1000)}s)`);
        return { ok: true as const, session: payload, degraded: true };
      }

      return {
        ok: false as const,
        status: 503 as const,
        code: "DISCORD_UNAVAILABLE",
        message: "Could not verify your Discord roles right now. Please try again.",
      };
    }

    const isStaff = memberRes.isMember ? evaluateStaffRoles(memberRes.roles) : false;
    const hasFactionRole = memberRes.isMember ? evaluateFactionRole(memberRes.roles) : false;
    return {
      ok: true as const,
      session: {
        ...payload,
        isGuildMember: memberRes.isMember,
        isStaff,
        hasFactionRole,
        rolesCheckedAt: Date.now(),
      },
    };
  })();

  inFlightRoleRefreshes.set(payload.userId, promise);
  try {
    return await promise;
  } finally {
    if (inFlightRoleRefreshes.get(payload.userId) === promise) {
      inFlightRoleRefreshes.delete(payload.userId);
    }
  }
}

export function applyRefreshedSessionCookie(
  response: NextResponse,
  session: EncryptedSessionPayload,
  refreshed: boolean,
): NextResponse {
  if (refreshed) {
    setSessionCookie(response, session);
  }
  return response;
}

export async function requireAuth(request: Request): Promise<EncryptedSessionPayload> {
  const session = await readSession(request);
  if (!session) {
    throw new HttpError(401, "UNAUTHENTICATED", "Please sign in with Discord to continue.");
  }
  return session;
}

export async function requireGuildMember(
  request: Request,
  options?: { forceRefresh?: boolean },
): Promise<{ session: EncryptedSessionPayload; refreshed: boolean }> {
  let session = await requireAuth(request);
  let refreshed = false;

  if (options?.forceRefresh || !session.isGuildMember || isRoleCacheStale(session)) {
    const refreshResult = await refreshSessionRoles(session);
    if (!refreshResult.ok) {
      throw new HttpError(refreshResult.status, refreshResult.code, refreshResult.message);
    }
    if (!refreshResult.degraded) {
      session = refreshResult.session;
      refreshed = true;
    }
  }

  if (!session.isGuildMember) {
    throw new HttpError(
      403,
      "NOT_GUILD_MEMBER",
      "You must be a member of the Discord server to submit an application.",
    );
  }

  return { session, refreshed };
}

/**
 * Authorizes a staff request. Always verifies session cookie and refreshes live
 * guild roles from Discord when `forceRefreshRoles` is true (required on every
 * mutation) or when cached roles are older than 60s. Fails closed on errors.
 */
export async function requireStaff(
  request: Request,
  options?: { forceRefreshRoles?: boolean },
): Promise<{ session: EncryptedSessionPayload; refreshed: boolean }> {
  let session = await requireAuth(request);
  let refreshed = false;

  if (options?.forceRefreshRoles || isRoleCacheStale(session)) {
    const recentlyVerified = Date.now() - session.rolesCheckedAt <= FORCE_REFRESH_MIN_GAP_MS;
    if (!options?.forceRefreshRoles || !recentlyVerified) {
      const refreshResult = await refreshSessionRoles(session);
      if (!refreshResult.ok) {
        throw new HttpError(refreshResult.status, refreshResult.code, refreshResult.message);
      }
      if (!refreshResult.degraded) {
        session = refreshResult.session;
        refreshed = true;
      }
    }
  }

  if (!session.isGuildMember) {
    throw new HttpError(
      403,
      "NOT_GUILD_MEMBER",
      "You must be a member of the Discord server to access staff tools.",
    );
  }

  if (!session.isStaff) {
    throw new HttpError(
      403,
      "FORBIDDEN",
      "You do not have the required staff role to access this resource.",
    );
  }

  return { session, refreshed };
}
