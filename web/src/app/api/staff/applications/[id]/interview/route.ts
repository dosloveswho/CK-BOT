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
import type { StaffMutationResponse } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: true });
    enforceRateLimit(`staff-interview:${session.userId}`, 15, 60_000);

    const { id: rawId } = await context.params;
    const id = parseUuidParam(rawId, "Application ID");

    const supabase = getSupabaseAdmin();
    const { data: current, error: currentError } = await supabase
      .from("applications")
      .select("id,interview_thread_id")
      .eq("id", id)
      .maybeSingle();

    if (currentError) {
      throw new Error(`INTERVIEW_LOOKUP_FAILED:${currentError.code ?? "unknown"}`);
    }

    if (!current) {
      throw new HttpError(404, "APPLICATION_NOT_FOUND", "Application not found.");
    }

    if (current.interview_thread_id) {
      throw new HttpError(
        409,
        "INTERVIEW_ALREADY_OPEN",
        "An interview thread already exists for this application.",
        { interviewThreadId: current.interview_thread_id },
      );
    }

    const { data: jobId, error: rpcError } = await supabase.rpc("enqueue_interview_thread", {
      p_application_id: id,
      p_staff_id: session.userId,
      p_staff_username: session.username,
    });

    if (rpcError) {
      throw new Error(`ENQUEUE_INTERVIEW_RPC_FAILED:${rpcError.code ?? "unknown"}`);
    }

    if (!jobId) {
      throw new HttpError(
        409,
        "INTERVIEW_ALREADY_OPEN",
        "An interview thread already exists or could not be queued.",
      );
    }

    await recordAudit({
      actorId: session.userId,
      actorUsername: session.username,
      action: "APP_INTERVIEW_OPENED",
      targetLabel: id,
      details: { applicationId: id, jobId: typeof jobId === "string" ? jobId : null },
    });

    const response = jsonOk<StaffMutationResponse>({
      ok: true,
      jobId: typeof jobId === "string" ? jobId : null,
    });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to queue interview thread.");
  }
}
