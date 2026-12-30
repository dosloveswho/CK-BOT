import "dotenv/config";
import { z } from "zod";

const SNOWFLAKE_RE = /^\d{17,20}$/;

function emptyToUndefined(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
}

function parseSnowflakeList(value: unknown): unknown {
  if (value === undefined || value === null) return [];
  if (Array.isArray(value)) return value;
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (trimmed.length === 0) return [];
  return trimmed
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

function isAllowedPortalUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === "https:") return true;
    return parsed.protocol === "http:" && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
  } catch {
    return false;
  }
}

const snowflakeSchema = z.string().regex(SNOWFLAKE_RE, "Must be a valid Discord snowflake ID (17-20 digits)");

function parseRoleMap(value: unknown): unknown {
  if (value === undefined || value === null) return {};
  if (typeof value === "object" && !Array.isArray(value)) return value;
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (trimmed.length === 0) return {};
  try {
    return JSON.parse(trimmed);
  } catch {
    return "__INVALID_JSON__";
  }
}

const roleMapSchema = z.record(snowflakeSchema, snowflakeSchema).default({});

const envSchema = z.object({
  DISCORD_TOKEN: z.preprocess(emptyToUndefined, z.string().min(1, "DISCORD_TOKEN is required")),
  DISCORD_CLIENT_ID: z.preprocess(emptyToUndefined, snowflakeSchema),
  DISCORD_GUILD_ID: z.preprocess(emptyToUndefined, snowflakeSchema),
  VERIFIED_ROLE_ID: z.preprocess(emptyToUndefined, snowflakeSchema),
  // Optional second role that is also treated as staff for ticket/application
  // management (see PermissionHandler.hasVerifiedRole).
  STAFF_ROLE_ID_2: z.preprocess(emptyToUndefined, snowflakeSchema.optional()),
  // Explicit allowlist of role IDs that staff may grant when approving an application.
  // Empty fails closed (approval is blocked until configured).
  APPROVED_ROLE_IDS: z.preprocess(parseSnowflakeList, z.array(snowflakeSchema).default([])),
  // Optional read-only role IDs displayed on the website roster/profile (e.g. leadership ranks)
  // that cannot be assigned via approve, promote, or role requests.
  DISPLAY_ONLY_ROLE_IDS: z.preprocess(parseSnowflakeList, z.array(snowflakeSchema).default([])),
  // Optional hidden secondary Discord server to mirror role changes to (Railway-only; never shown on website).
  MIRROR_GUILD_ID: z.preprocess(emptyToUndefined, snowflakeSchema.optional()),
  // Optional JSON map {"PRIMARY_ROLE_ID":"MIRROR_ROLE_ID"} for role mirroring; falls back to exact role name match.
  MIRROR_ROLE_MAP: z.preprocess(parseRoleMap, roleMapSchema),
  TICKET_CATEGORY_ID: z.preprocess(emptyToUndefined, snowflakeSchema),
  APPLICATION_LOG_CHANNEL_ID: z.preprocess(emptyToUndefined, snowflakeSchema),
  // Optional dedicated channel for web application notifications and private interview threads.
  // Falls back to APPLICATION_LOG_CHANNEL_ID when unset.
  APPLICATION_REVIEW_CHANNEL_ID: z.preprocess(emptyToUndefined, snowflakeSchema.optional()),
  // Optional public URL of the Vercel Next.js web portal (e.g. https://faction.vercel.app).
  // Enables Link Button on /setup_ticket and portal links in bot notifications.
  WEB_PORTAL_URL: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .url("WEB_PORTAL_URL must be a valid URL")
      .refine(isAllowedPortalUrl, "WEB_PORTAL_URL must use https:// (or http://localhost / http://127.0.0.1)")
      .transform((url) => url.replace(/\/+$/, ""))
      .optional(),
  ),
  // Outbox worker poll interval in milliseconds (1000-60000).
  BOT_JOB_POLL_MS: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int("BOT_JOB_POLL_MS must be an integer").min(1000).max(60000).default(5000),
  ),
  SUPABASE_URL: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .url("SUPABASE_URL must be a valid URL")
      .refine((url) => url.startsWith("https://"), "SUPABASE_URL must use https://"),
  ),
  SUPABASE_SERVICE_ROLE_KEY: z.preprocess(emptyToUndefined, z.string().min(1, "SUPABASE_SERVICE_ROLE_KEY is required")),
  TRANSCRIPT_STORAGE_BUCKET: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .min(1)
      .max(128)
      .regex(/^[a-zA-Z0-9._-]+$/, "Invalid storage bucket name")
      .optional(),
  ),
  DRAFT_TTL_HOURS: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int("DRAFT_TTL_HOURS must be an integer").min(1).max(720).default(24),
  ),
  AGREEMENT_VERSION: z.preprocess(emptyToUndefined, z.string().min(1).max(32).default("v1.0")),
  NODE_ENV: z.preprocess(emptyToUndefined, z.string().min(1).default("production")),
  LOG_LEVEL: z.preprocess(emptyToUndefined, z.enum(["debug", "info", "warn", "error"]).default("info")),
});

export type AppConfig = z.infer<typeof envSchema>;

/**
 * Parses and validates environment variables without printing raw values or secrets.
 */
export function parseConfig(env: NodeJS.ProcessEnv): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`).join("\n");
    throw new Error(`Invalid environment configuration:\n${details}`);
  }
  return parsed.data;
}

function loadConfig(): AppConfig {
  try {
    return parseConfig(process.env);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid environment configuration.";
    process.stderr.write(`${message}\n`);
    process.exit(1);
  }
}

export const config = loadConfig();
