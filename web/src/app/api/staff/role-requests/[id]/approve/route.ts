import { recordAudit } from "@/lib/audit";
import { applyRefreshedSessionCookie, requireStaff } from "@/lib/auth";
import { getEnv } from "@/lib/env";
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
import { approveRoleRequestSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: true });
    enforceRateLimit(`staff-role-req-approve:${session.userId}`, 20, 60_000);

    const { id: rawId } = await context.params;
    const id = parseUuidParam(rawId, "Role Request ID");
    const input = await parseJsonBody(request, approveRoleRequestSchema, 4_096);

    const env = getEnv();
    if (env.APPROVED_ROLE_IDS.length === 0) {
      throw new HttpError(403, "APPROVED_ROLES_UNCONFIGURED", "No roles are configured in APPROVED_ROLE_IDS.");
    }

    const supabase = getSupabaseAdmin();
    const { data: reqRow, error: reqErr } = await supabase
      .from("role_requests")
      .select("id,status,requested_role_id,requested_role_name")
      .eq("id", id)
      .maybeSingle();

    if (reqErr) {
      throw new Error(`ROLE_REQUEST_LOOKUP_FAILED:${reqErr.code ?? "unknown"}`);
    }
    if (!reqRow) {
      throw new HttpError(404, "ROLE_REQUEST_NOT_FOUND", "Role request not found.");
    }
    if (reqRow.status !== "PENDING") {
      throw new HttpError(409, "INVALID_STATUS", `Only pending requests can be approved (current: ${reqRow.status}).`);
    }

    const finalRoleId = input.roleId ?? reqRow.requested_role_id;
    if (!env.APPROVED_ROLE_IDS.includes(finalRoleId)) {
      throw new HttpError(403, "ROLE_NOT_ALLOWLISTED", "The selected role is not in APPROVED_ROLE_IDS.");
    }

    const { data: roleRow } = await supabase
      .from("guild_roles_cache")
      .select("name")
      .eq("role_id", finalRoleId)
      .eq("allowlisted", true)
      .maybeSingle();

    const finalRoleName =
      typeof roleRow?.name === "string" && roleRow.name.trim().length > 0
        ? roleRow.name.trim()
        : finalRoleId === reqRow.requested_role_id
          ? reqRow.requested_role_name
          : `Role ${finalRoleId}`;

    const { data: jobId, error: rpcError } = await supabase.rpc("approve_role_request", {
      p_request_id: id,
      p_staff_id: session.userId,
      p_staff_username: session.username,
      p_final_role_id: finalRoleId,
      p_final_role_name: finalRoleName,
      p_review_note: input.reviewNote ?? null,
    });

    if (rpcError) {
      throw new Error(`APPROVE_ROLE_REQUEST_RPC_FAILED:${rpcError.code ?? "unknown"}`);
    }
    if (!jobId) {
      throw new HttpError(409, "ROLE_REQUEST_CONFLICT", "This role request was already processed.");
    }

    await recordAudit({
      actorId: session.userId,
      actorUsername: session.username,
      action: "ROLE_REQUEST_APPROVED",
      targetLabel: id,
      details: { requestId: id, roleId: finalRoleId, roleName: finalRoleName },
    });

    const response = jsonOk<StaffMutationResponse>({
      ok: true,
      jobId: typeof jobId === "string" ? jobId : null,
    });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to approve role request.");
  }
}
