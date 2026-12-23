import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getEnv } from "./env";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let cachedClient: SupabaseClient | null = null;

/**
 * Returns a lazy singleton Supabase service-role client configured to bypass
 * Next.js fetch caching. Server-only — never import in Client Components.
 */
export function getSupabaseAdmin(): SupabaseClient {
  if (!cachedClient) {
    const env = getEnv();
    cachedClient = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: {
        fetch: (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
          fetch(input, { ...init, cache: "no-store" }),
      },
    });
  }
  return cachedClient;
}

export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

interface PgErrorLike {
  code?: unknown;
  message?: unknown;
}

export function getPgErrorCode(error: unknown): string | null {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as PgErrorLike).code;
    if (typeof code === "string") return code;
  }
  return null;
}

export function isUniqueViolation(error: unknown): boolean {
  return getPgErrorCode(error) === "23505";
}

export function isCheckViolation(error: unknown): boolean {
  return getPgErrorCode(error) === "23514";
}

export function isForeignKeyViolation(error: unknown): boolean {
  return getPgErrorCode(error) === "23503";
}
