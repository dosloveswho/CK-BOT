import { recordAudit } from "@/lib/audit";
import { applyRefreshedSessionCookie, requireStaff } from "@/lib/auth";
import { SNOWFLAKE_RE } from "@/lib/env";
import {
  assertSameOrigin,
  enforceRateLimit,
  HttpError,
  jsonError,
  jsonOk,
  parseJsonBody,
} from "@/lib/security";
import { getSupabaseAdmin } from "@/lib/supabase";
import { reasonSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ userId: string }> },
) {
  try {
    assertSameOrigin(request);
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: true });
    enforceRateLimit(`roster-ck:${session.userId}`, 15, 60_000);

    const { userId } = await context.params;
    if (!SNOWFLAKE_RE.test(userId)) {
      throw new HttpError(400, "INVALID_USER_ID", "Invalid Discord user ID.");
    }

    const { reason } = await parseJsonBody(request, reasonSchema, 4_096);
    const supabase = getSupabaseAdmin();

    const [appRes, memberRes] = await Promise.all([
      supabase
        .from("applications")
        .select("id,username")
        .eq("user_id", userId)
        .eq("status", "APPROVED")
        .is("deleted_at", null)
        .order("reviewed_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase.from("guild_members_cache").select("username").eq("user_id", userId).maybeSingle(),
    ]);

    const targetUsername = memberRes.data?.username ?? appRes.data?.username ?? userId;

    if (appRes.data?.id) {
      await supabase
        .from("applications")
        .update({
          status: "CK",
          ck_by: session.userId,
          ck_at: new Date().toISOString(),
          ck_reason: reason,
        })
        .eq("id", appRes.data.id)
        .eq("status", "APPROVED");

      await supabase.from("staff_actions").insert({
        application_id: appRes.data.id,
        staff_id: session.userId,
        staff_username: session.username,
        action: "CK",
        reason,
        metadata: { source: "roster" },
      });
    }

    const { data: job, error: jobErr } = await supabase
      .from("bot_jobs")
      .insert({
        application_id: appRes.data?.id ?? null,
        role_request_id: null,
        job_type: "DIRECT_CK_SYNC",
        status: "PENDING",
        requested_by: session.userId,
        payload: {
          user_id: userId,
          username: targetUsername,
          staff_id: session.userId,
          staff_username: session.username,
          reason,
        },
      })
      .select("id")
      .single();

    if (jobErr) {
      throw new Error(`DIRECT_CK_JOB_FAILED:${jobErr.code ?? "unknown"}`);
    }

    await recordAudit({
      actorId: session.userId,
      actorUsername: session.username,
      action: "ROSTER_CK",
      targetUserId: userId,
      targetLabel: targetUsername,
      details: { reason: reason.slice(0, 200) },
    });

    const response = jsonOk({ ok: true, jobId: job?.id ?? null });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to queue direct CK.");
  }
}
