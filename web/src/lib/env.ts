import { z } from "zod";

export const SNOWFLAKE_RE = /^\d{17,20}$/;

function emptyToUndefined(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
}

function stripTrailingSlash(value: unknown): unknown {
  if (typeof value !== "string") return value;
  return value.trim().replace(/\/+$/, "");
}

function parseSnowflakeList(value: unknown): unknown {
  if (value === undefined || value === null) return [];
  if (Array.isArray(value)) return value;
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (trimmed.length === 0) return [];
  return Array.from(
    new Set(
      trimmed
        .split(",")
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0),
    ),
  );
}

export const snowflakeSchema = z
  .string()
  .regex(SNOWFLAKE_RE, "Must be a valid Discord snowflake ID (17-20 digits)");

function isAllowedAppUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.pathname !== "/" && parsed.pathname !== "") return false;
    if (parsed.search || parsed.hash) return false;
    if (parsed.protocol === "https:") return true;
    if (parsed.protocol === "http:") {
      return parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
    }
    return false;
  } catch {
    return false;
  }
}

const serverEnvSchema = z.object({
  SUPABASE_URL: z.preprocess(
    (v) => {
      const cleaned = emptyToUndefined(v);
      return typeof cleaned === "string" ? stripTrailingSlash(cleaned) : cleaned;
    },
    z
      .string()
      .url("SUPABASE_URL must be a valid URL")
      .refine((url) => url.startsWith("https://"), "SUPABASE_URL must use https://"),
  ),
  SUPABASE_SERVICE_ROLE_KEY: z.preprocess(
    emptyToUndefined,
    z.string().min(1, "SUPABASE_SERVICE_ROLE_KEY is required"),
  ),
  DISCORD_CLIENT_ID: z.preprocess(emptyToUndefined, snowflakeSchema),
  DISCORD_CLIENT_SECRET: z.preprocess(
    emptyToUndefined,
    z.string().min(1, "DISCORD_CLIENT_SECRET is required"),
  ),
  DISCORD_GUILD_ID: z.preprocess(emptyToUndefined, snowflakeSchema),
  VERIFIED_ROLE_ID: z.preprocess(emptyToUndefined, snowflakeSchema),
  STAFF_ROLE_ID_2: z.preprocess(emptyToUndefined, snowflakeSchema.optional()),
  APPROVED_ROLE_IDS: z.preprocess(
    parseSnowflakeList,
    z.array(snowflakeSchema).default([]),
  ),
  DISPLAY_ONLY_ROLE_IDS: z.preprocess(
    parseSnowflakeList,
    z.array(snowflakeSchema).default([]),
  ),
  SESSION_SECRET: z.preprocess(
    emptyToUndefined,
    z.string().min(32, "SESSION_SECRET must be at least 32 characters"),
  ),
  APP_URL: z.preprocess(
    (v) => {
      const cleaned = emptyToUndefined(v);
      return typeof cleaned === "string" ? stripTrailingSlash(cleaned) : cleaned;
    },
    z
      .string()
      .url("APP_URL must be a valid URL")
      .refine(
        isAllowedAppUrl,
        "APP_URL must be an origin using https:// (or http://localhost / http://127.0.0.1) with no path or trailing slash",
      ),
  ),
  AGREEMENT_VERSION: z.preprocess(
    emptyToUndefined,
    z.string().min(1).max(32).default("v1.0"),
  ),
  NEXT_PUBLIC_FACTION_NAME: z.preprocess(
    emptyToUndefined,
    z.string().min(1).max(64).default("Faction Portal"),
  ),
});

export type WebEnv = z.infer<typeof serverEnvSchema>;

let cachedEnv: WebEnv | null = null;

/**
 * Parses and validates server environment variables without printing secret values.
 */
export function parseEnv(raw: NodeJS.ProcessEnv): WebEnv {
  const parsed = serverEnvSchema.safeParse(raw);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`)
      .join("\n");
    throw new Error(`Invalid web portal environment configuration:\n${details}`);
  }
  return parsed.data;
}

/**
 * Lazily parses and caches server environment variables so `next build`
 * succeeds without runtime secrets present.
 */
export function getEnv(): WebEnv {
  if (!cachedEnv) {
    cachedEnv = parseEnv(process.env);
  }
  return cachedEnv;
}

/** Safe helper usable during static rendering or Server Components without full secrets. */
export function getPublicFactionName(): string {
  const raw = process.env.NEXT_PUBLIC_FACTION_NAME?.trim();
  return raw && raw.length > 0 ? raw.slice(0, 64) : "Faction Portal";
}

/** Safe helper returning the configured agreement version or default "v1.0". */
export function getPublicAgreementVersion(): string {
  const raw = process.env.AGREEMENT_VERSION?.trim();
  return raw && raw.length > 0 ? raw.slice(0, 32) : "v1.0";
}

export function isSecureAppUrl(): boolean {
  try {
    return getEnv().APP_URL.startsWith("https://");
  } catch {
    return process.env.NODE_ENV === "production";
  }
}

export function getAppOrigin(): string {
  return new URL(getEnv().APP_URL).origin;
}
