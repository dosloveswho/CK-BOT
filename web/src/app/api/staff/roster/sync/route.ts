import { recordAudit } from "@/lib/audit";
import { applyRefreshedSessionCookie, requireStaff } from "@/lib/auth";
import { assertSameOrigin, enforceRateLimit, jsonError, jsonOk } from "@/lib/security";
import { getSupabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: false });
    enforceRateLimit(`staff-roster-sync:${session.userId}`, 4, 60_000, "A roster sync was requested moments ago. Please wait a bit.");

    const supabase = getSupabaseAdmin();

    // Reuse any active queued/running sync job instead of piling up duplicate full-guild fetches.
    const { data: existing } = await supabase
      .from("bot_jobs")
      .select("id,status,created_at")
      .eq("job_type", "FORCE_ROSTER_SYNC")
      .in("status", ["PENDING", "PROCESSING"])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existing) {
      const response = jsonOk({
        ok: true,
        jobId: existing.id as string,
        status: existing.status as string,
        reused: true,
      });
      return applyRefreshedSessionCookie(response, session, refreshed);
    }

    const { data: job, error } = await supabase
      .from("bot_jobs")
      .insert({
        application_id: null,
        role_request_id: null,
        job_type: "FORCE_ROSTER_SYNC",
        status: "PENDING",
        requested_by: session.userId,
        payload: {
          staff_id: session.userId,
          staff_username: session.username,
        },
      })
      .select("id,status")
      .single();

    if (error || !job) {
      throw new Error(`FORCE_SYNC_JOB_FAILED:${error?.code ?? "unknown"}`);
    }

    await recordAudit({
      actorId: session.userId,
      actorUsername: session.username,
      action: "ROSTER_SYNC",
      targetLabel: "guild_members_cache",
      details: { jobId: job.id as string },
    });

    const response = jsonOk({
      ok: true,
      jobId: job.id as string,
      status: job.status as string,
      reused: false,
    });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to queue Discord roster sync.");
  }
}
