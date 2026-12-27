import { recordAudit } from "@/lib/audit";
import { applyRefreshedSessionCookie, requireStaff } from "@/lib/auth";
import {
  assertSameOrigin,
  enforceRateLimit,
  HttpError,
  jsonError,
  jsonOk,
  parseJsonBody,
  parseUuidParam,
} from "@/lib/security";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { StaffMutationResponse } from "@/lib/types";
import { rejectRoleRequestSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: true });
    enforceRateLimit(`staff-role-req-reject:${session.userId}`, 20, 60_000);

    const { id: rawId } = await context.params;
    const id = parseUuidParam(rawId, "Role Request ID");
    const { reviewNote } = await parseJsonBody(request, rejectRoleRequestSchema, 4_096);

    const supabase = getSupabaseAdmin();
    const { data: jobId, error: rpcError } = await supabase.rpc("reject_role_request", {
      p_request_id: id,
      p_staff_id: session.userId,
      p_staff_username: session.username,
      p_review_note: reviewNote,
    });

    if (rpcError) {
      throw new Error(`REJECT_ROLE_REQUEST_RPC_FAILED:${rpcError.code ?? "unknown"}`);
    }

    if (!jobId) {
      const { data: current } = await supabase
        .from("role_requests")
        .select("status")
        .eq("id", id)
        .maybeSingle();

      if (!current) {
        throw new HttpError(404, "ROLE_REQUEST_NOT_FOUND", "Role request not found.");
      }
      throw new HttpError(
        409,
        "INVALID_STATUS",
        `Only pending requests can be rejected (current: ${current.status}).`,
      );
    }

    await recordAudit({
      actorId: session.userId,
      actorUsername: session.username,
      action: "ROLE_REQUEST_REJECTED",
      targetLabel: id,
      details: { requestId: id, reviewNote: reviewNote.slice(0, 200) },
    });

    const response = jsonOk<StaffMutationResponse>({
      ok: true,
      jobId: typeof jobId === "string" ? jobId : null,
    });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to reject role request.");
  }
}
