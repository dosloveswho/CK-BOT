import { recordAudit } from "@/lib/audit";
import { applyRefreshedSessionCookie, requireStaff } from "@/lib/auth";
import {
  assertSameOrigin,
  enforceRateLimit,
  HttpError,
  jsonError,
  jsonOk,
  parseUuidParam,
} from "@/lib/security";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { RetryJobResponse } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ jobId: string }> },
) {
  try {
    assertSameOrigin(request);
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: true });
    enforceRateLimit(`staff-retry-job:${session.userId}`, 20, 60_000);

    const { jobId: rawJobId } = await context.params;
    const jobId = parseUuidParam(rawJobId, "Job ID");

    const supabase = getSupabaseAdmin();
    const { data: retried, error: rpcError } = await supabase.rpc("retry_bot_job", {
      p_job_id: jobId,
    });

    if (rpcError) {
      throw new Error(`RETRY_JOB_RPC_FAILED:${rpcError.code ?? "unknown"}`);
    }

    if (retried !== true) {
      const { data: current } = await supabase
        .from("bot_jobs")
        .select("status")
        .eq("id", jobId)
        .maybeSingle();

      if (!current) {
        throw new HttpError(404, "JOB_NOT_FOUND", "Bot sync job not found.");
      }

      throw new HttpError(
        409,
        "JOB_NOT_RETRYABLE",
        `Only failed jobs can be retried (current status: ${current.status}).`,
      );
    }

    await recordAudit({
      actorId: session.userId,
      actorUsername: session.username,
      action: "BOT_JOB_RETRIED",
      targetLabel: jobId,
      details: { jobId },
    });

    const response = jsonOk<RetryJobResponse>({
      ok: true,
      retried: true,
    });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to retry bot sync job.");
  }
}
