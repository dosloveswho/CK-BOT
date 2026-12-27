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
import { reasonSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: true });
    enforceRateLimit(`staff-reject:${session.userId}`, 20, 60_000);

    const { id: rawId } = await context.params;
    const id = parseUuidParam(rawId, "Application ID");
    const { reason } = await parseJsonBody(request, reasonSchema, 8_192);

    const supabase = getSupabaseAdmin();
    const { data: jobId, error: rpcError } = await supabase.rpc("web_reject_application", {
      p_application_id: id,
      p_staff_id: session.userId,
      p_staff_username: session.username,
      p_reason: reason,
    });

    if (rpcError) {
      throw new Error(`WEB_REJECT_RPC_FAILED:${rpcError.code ?? "unknown"}`);
    }

    if (!jobId) {
      const { data: current } = await supabase
        .from("applications")
        .select("status")
        .eq("id", id)
        .maybeSingle();

      if (!current) {
        throw new HttpError(404, "APPLICATION_NOT_FOUND", "Application not found.");
      }
      if (current.status !== "PENDING") {
        throw new HttpError(
          409,
          "INVALID_STATUS",
          `Only pending applications can be rejected (current status: ${current.status}).`,
        );
      }
      throw new HttpError(409, "REJECT_CONFLICT", "Application could not be rejected.");
    }

    await recordAudit({
      actorId: session.userId,
      actorUsername: session.username,
      action: "APP_REJECTED",
      targetLabel: id,
      details: { applicationId: id, reason: reason.slice(0, 200) },
    });

    const response = jsonOk<StaffMutationResponse>({
      ok: true,
      jobId: typeof jobId === "string" ? jobId : null,
    });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to reject application.");
  }
}
