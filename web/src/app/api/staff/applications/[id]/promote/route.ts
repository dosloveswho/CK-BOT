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
import { promoteMemberSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: true });
    enforceRateLimit(`staff-promote:${session.userId}`, 20, 60_000);

    const { id: rawId } = await context.params;
    const id = parseUuidParam(rawId, "Application ID");
    const { roleId, reason } = await parseJsonBody(request, promoteMemberSchema, 4_096);

    const env = getEnv();
    if (env.APPROVED_ROLE_IDS.length === 0) {
      throw new HttpError(
        403,
        "APPROVED_ROLES_UNCONFIGURED",
        "No approval roles are configured in APPROVED_ROLE_IDS.",
      );
    }
    if (!env.APPROVED_ROLE_IDS.includes(roleId)) {
      throw new HttpError(
        403,
        "ROLE_NOT_ALLOWLISTED",
        "The selected role is not in the allowed roles list.",
      );
    }

    const supabase = getSupabaseAdmin();
    const { data: roleRow, error: roleError } = await supabase
      .from("guild_roles_cache")
      .select("name")
      .eq("role_id", roleId)
      .eq("allowlisted", true)
      .maybeSingle();

    if (roleError) {
      throw new Error(`ROLE_CACHE_LOOKUP_FAILED:${roleError.code ?? "unknown"}`);
    }

    const roleName =
      typeof roleRow?.name === "string" && roleRow.name.trim().length > 0
        ? roleRow.name.trim()
        : `Role ${roleId}`;

    const { data: jobId, error: rpcError } = await supabase.rpc("promote_application_member", {
      p_application_id: id,
      p_staff_id: session.userId,
      p_staff_username: session.username,
      p_new_role_id: roleId,
      p_new_role_name: roleName,
      p_reason: reason ?? null,
    });

    if (rpcError) {
      throw new Error(`PROMOTE_MEMBER_RPC_FAILED:${rpcError.code ?? "unknown"}`);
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
      throw new HttpError(
        409,
        "INVALID_STATUS",
        `Only APPROVED members can be promoted or changed (current status: ${current.status}).`,
      );
    }

    await recordAudit({
      actorId: session.userId,
      actorUsername: session.username,
      action: "APP_PROMOTED",
      targetLabel: id,
      details: { applicationId: id, roleId, roleName, reason: reason ? reason.slice(0, 200) : null },
    });

    const response = jsonOk<StaffMutationResponse>({
      ok: true,
      jobId: typeof jobId === "string" ? jobId : null,
    });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to promote member.");
  }
}
