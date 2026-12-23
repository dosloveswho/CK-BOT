import { createClient, PostgrestError } from "@supabase/supabase-js";
import { config } from "../config";

const DEFAULT_FETCH_TIMEOUT_MS = 10_000;

function fetchWithTimeout(input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]): Promise<Response> {
  if (init?.signal) {
    return fetch(input, init);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`Supabase request timed out after ${DEFAULT_FETCH_TIMEOUT_MS}ms`)), DEFAULT_FETCH_TIMEOUT_MS);
  timer.unref?.();
  return fetch(input, { ...init, signal: controller.signal }).finally(() => clearTimeout(timer));
}

// Service-role key is required: the bot is a trusted backend service and
// needs to bypass default-deny row-level security on all tables.
export const supabase = createClient(config.SUPABASE_URL, config.SUPABASE_SERVICE_ROLE_KEY, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
  },
  global: {
    fetch: fetchWithTimeout,
  },
});

export interface SupabaseErrorLike {
  message?: string;
  code?: string;
  details?: string | null;
  hint?: string | null;
}

export class SupabaseRepoError extends Error {
  readonly code?: string;
  readonly details?: string | null;
  readonly hint?: string | null;

  constructor(context: string, error?: SupabaseErrorLike | PostgrestError | null) {
    const parts: string[] = [error?.message ?? "unknown error"];
    if (error?.code) parts.push(`code=${error.code}`);
    if (error?.details) parts.push(`details=${error.details}`);
    if (error?.hint) parts.push(`hint=${error.hint}`);
    super(`${context}: ${parts.join(" | ")}`);
    this.name = "SupabaseRepoError";
    this.code = error?.code;
    this.details = error?.details;
    this.hint = error?.hint;
  }
}

export function formatSupabaseError(context: string, error?: SupabaseErrorLike | PostgrestError | null): SupabaseRepoError {
  return new SupabaseRepoError(context, error);
}

export function isUniqueViolation(err: unknown): boolean {
  if (err instanceof SupabaseRepoError && err.code === "23505") return true;
  if (typeof err === "object" && err !== null && "code" in err && (err as { code?: unknown }).code === "23505") return true;
  return err instanceof Error && err.message.includes("code=23505");
}

export async function checkSupabaseHealth(): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await supabase.from("tickets").select("id").limit(1);
  if (error) {
    return { ok: false, error: formatSupabaseError("Supabase health check failed", error).message };
  }
  return { ok: true };
}
