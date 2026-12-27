import { getPgErrorCode, getSupabaseAdmin } from "./supabase";

export interface RecordAuditInput {
  actorId: string;
  actorUsername: string;
  action: string;
  targetUserId?: string | null;
  targetLabel?: string | null;
  details?: Record<string, unknown>;
}

/**
 * Checks whether a Supabase/PostgREST error indicates a table from Migration 007
 * has not been created yet (Postgres 42P01 / PostgREST PGRST205).
 */
export function isMissingTableError(error: unknown): boolean {
  const code = getPgErrorCode(error);
  return code === "42P01" || code === "PGRST205";
}

/**
 * Appends an entry to audit_log. NEVER throws: missing migration or transient
 * audit failures must not break primary staff actions. Never pass secrets or
 * full application essays in `details`.
 */
export async function recordAudit(input: RecordAuditInput): Promise<void> {
  try {
    const supabase = getSupabaseAdmin();
    const { error } = await supabase.from("audit_log").insert({
      actor_id: input.actorId,
      actor_username: input.actorUsername,
      action: input.action,
      target_user_id: input.targetUserId ?? null,
      target_label: input.targetLabel ? input.targetLabel.slice(0, 160) : null,
      details: input.details ?? {},
    });

    if (error && !isMissingTableError(error)) {
      // eslint-disable-next-line no-console
      console.error(`[audit] insert failed (${error.code ?? "unknown"})`);
    }
  } catch (err) {
    const code = getPgErrorCode(err);
    if (code !== "42P01" && code !== "PGRST205") {
      // eslint-disable-next-line no-console
      console.error(`[audit] unexpected error (${code ?? "unknown"})`);
    }
  }
}
