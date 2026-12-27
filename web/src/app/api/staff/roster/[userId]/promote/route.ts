import { recordAudit } from "@/lib/audit";
import { applyRefreshedSessionCookie, requireStaff } from "@/lib/auth";
import { getEnv, SNOWFLAKE_RE } from "@/lib/env";
import {
  assertSameOrigin,
  enforceRateLimit,
  HttpError,
  jsonError,
  jsonOk,
  parseJsonBody,
} from "@/lib/security";
import { getSupabaseAdmin } from "@/lib/supabase";
import { promoteMemberSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ userId: string }> },
) {
  try {
    assertSameOrigin(request);
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: true });
    enforceRateLimit(`roster-promote:${session.userId}`, 20, 60_000);

    const { userId } = await context.params;
    if (!SNOWFLAKE_RE.test(userId)) {
      throw new HttpError(400, "INVALID_USER_ID", "Invalid Discord user ID.");
    }

    const { roleId, reason } = await parseJsonBody(request, promoteMemberSchema, 4_096);
    const env = getEnv();
    if (env.APPROVED_ROLE_IDS.length === 0 || !env.APPROVED_ROLE_IDS.includes(roleId)) {
      throw new HttpError(403, "ROLE_NOT_ALLOWLISTED", "Selected role is not in APPROVED_ROLE_IDS.");
    }

    const supabase = getSupabaseAdmin();
    const [roleRes, appRes, memberRes] = await Promise.all([
      supabase.from("guild_roles_cache").select("name").eq("role_id", roleId).maybeSingle(),
      supabase
        .from("applications")
        .select("id,assigned_role_id,username")
        .eq("user_id", userId)
        .eq("status", "APPROVED")
        .is("deleted_at", null)
        .order("reviewed_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase.from("guild_members_cache").select("username,highest_role_id").eq("user_id", userId).maybeSingle(),
    ]);

    const roleName =
      typeof roleRes.data?.name === "string" && roleRes.data.name.trim().length > 0
        ? roleRes.data.name.trim()
        : `Role ${roleId}`;
    const targetUsername = memberRes.data?.username ?? appRes.data?.username ?? userId;
    const prevRoleId = appRes.data?.assigned_role_id ?? memberRes.data?.highest_role_id ?? null;

    if (appRes.data?.id) {
      await supabase
        .from("applications")
        .update({ assigned_role_id: roleId })
        .eq("id", appRes.data.id)
        .eq("status", "APPROVED");

      await supabase.from("staff_actions").insert({
        application_id: appRes.data.id,
        staff_id: session.userId,
        staff_username: session.username,
        action: "PROMOTED",
        reason: reason ?? null,
        metadata: { prev_role_id: prevRoleId, new_role_id: roleId, role_name: roleName, source: "roster" },
      });
    }

    const { data: job, error: jobErr } = await supabase
      .from("bot_jobs")
      .insert({
        application_id: appRes.data?.id ?? null,
        role_request_id: null,
        job_type: "DIRECT_ROLE_SYNC",
        status: "PENDING",
        requested_by: session.userId,
        payload: {
          mode: "swap_role",
          kind: "promotion",
          user_id: userId,
          username: targetUsername,
          prev_role_id: prevRoleId,
          new_role_id: roleId,
          new_role_name: roleName,
          staff_id: session.userId,
          staff_username: session.username,
          reason: reason ?? null,
        },
      })
      .select("id")
      .single();

    if (jobErr) {
      throw new Error(`DIRECT_PROMOTE_JOB_FAILED:${jobErr.code ?? "unknown"}`);
    }

    await recordAudit({
      actorId: session.userId,
      actorUsername: session.username,
      action: "ROSTER_PROMOTE",
      targetUserId: userId,
      targetLabel: targetUsername,
      details: { prevRoleId, newRoleId: roleId, roleName, reason: reason ? reason.slice(0, 200) : null },
    });

    const response = jsonOk({ ok: true, jobId: job?.id ?? null });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to queue direct promotion.");
  }
}
