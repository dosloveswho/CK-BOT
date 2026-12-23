import { supabase, formatSupabaseError } from "./supabaseClient";
import { BotJobRow } from "../types";

const MAX_LAST_ERROR_LENGTH = 1000;

function truncateError(message: string): string {
  const clean = message.trim() || "Unknown error";
  return clean.length > MAX_LAST_ERROR_LENGTH ? `${clean.slice(0, MAX_LAST_ERROR_LENGTH - 1)}…` : clean;
}

export interface BotJobCompleteResult {
  discord_thread_id?: string | null;
  discord_message_id?: string | null;
  last_error?: string | null;
}

export class BotJobsRepo {
  /** Atomically claim up to `limit` PENDING jobs (or stale PROCESSING jobs > 2m old). */
  static async claim(limit = 5): Promise<BotJobRow[]> {
    const safeLimit = Math.min(Math.max(Math.trunc(limit) || 5, 1), 50);
    const { data, error } = await supabase.rpc("claim_bot_jobs", { p_limit: safeLimit });
    if (error) throw formatSupabaseError("Failed to claim bot jobs", error);
    return (data as BotJobRow[]) ?? [];
  }

  /** Mark a claimed PROCESSING job COMPLETED, optionally storing Discord IDs or non-fatal warning text. */
  static async complete(jobId: string, result: BotJobCompleteResult = {}): Promise<boolean> {
    const { data, error } = await supabase
      .from("bot_jobs")
      .update({
        status: "COMPLETED",
        completed_at: new Date().toISOString(),
        locked_at: null,
        discord_thread_id: result.discord_thread_id ?? null,
        discord_message_id: result.discord_message_id ?? null,
        last_error: result.last_error ? truncateError(result.last_error) : null,
      })
      .eq("id", jobId)
      .eq("status", "PROCESSING")
      .select("id")
      .maybeSingle();

    if (error) throw formatSupabaseError(`Failed to complete bot job ${jobId}`, error);
    return !!data;
  }

  /**
   * Mark a PROCESSING job failed. If `retryable` is true and `attempts < max_attempts`,
   * resets it to PENDING for retry; otherwise marks it permanently FAILED.
   */
  static async fail(jobId: string, errorMessage: string, retryable = true): Promise<boolean> {
    const { data: current, error: fetchError } = await supabase
      .from("bot_jobs")
      .select("attempts, max_attempts")
      .eq("id", jobId)
      .eq("status", "PROCESSING")
      .maybeSingle();

    if (fetchError) throw formatSupabaseError(`Failed to inspect bot job ${jobId}`, fetchError);
    if (!current) return false;

    const shouldRetry = retryable && current.attempts < current.max_attempts;
    const { data, error } = await supabase
      .from("bot_jobs")
      .update({
        status: shouldRetry ? "PENDING" : "FAILED",
        locked_at: null,
        last_error: truncateError(errorMessage),
      })
      .eq("id", jobId)
      .eq("status", "PROCESSING")
      .select("id")
      .maybeSingle();

    if (error) throw formatSupabaseError(`Failed to mark bot job ${jobId} failed`, error);
    return !!data;
  }

  /** Reset a FAILED job back to PENDING via transactional RPC. */
  static async retry(jobId: string): Promise<boolean> {
    const { data, error } = await supabase.rpc("retry_bot_job", { p_job_id: jobId });
    if (error) throw formatSupabaseError(`Failed to retry bot job ${jobId}`, error);
    return Boolean(data);
  }

  /** Record the created private Discord interview thread ID on the application (only if unset). */
  static async setApplicationInterviewThread(applicationId: string, threadId: string): Promise<boolean> {
    const { data, error } = await supabase
      .from("applications")
      .update({ interview_thread_id: threadId })
      .eq("id", applicationId)
      .is("interview_thread_id", null)
      .select("id")
      .maybeSingle();

    if (error) throw formatSupabaseError(`Failed to link interview thread to application ${applicationId}`, error);
    return !!data;
  }
}
