import { recordAudit } from "@/lib/audit";
import { applyRefreshedSessionCookie, requireStaff } from "@/lib/auth";
import { assertSameOrigin, enforceRateLimit, jsonError, jsonOk } from "@/lib/security";
import { getSupabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: true });
    enforceRateLimit(
      `staff-roster-mirror-pull:${session.userId}`,
      2,
      60_000,
      "A full role & nickname sync was requested moments ago. Please wait a minute.",
    );

    const supabase = getSupabaseAdmin();

    // Reuse an already queued/running mirror_pull job instead of duplicating heavy full-guild syncs.
    const { data: activeJobs } = await supabase
      .from("bot_jobs")
      .select("id,status,payload,created_at")
      .eq("job_type", "FORCE_ROSTER_SYNC")
      .in("status", ["PENDING", "PROCESSING"])
      .order("created_at", { ascending: false })
      .limit(5);

    const existing = ((activeJobs ?? []) as Array<{
      id: string;
      status: string;
      payload?: { mode?: string } | null;
    }>).find((j) => j.payload?.mode === "mirror_pull");

    if (existing) {
      const response = jsonOk({
        ok: true,
        jobId: existing.id,
        status: existing.status,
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
          mode: "mirror_pull",
          sync_nicknames: true,
          staff_id: session.userId,
          staff_username: session.username,
        },
      })
      .select("id,status")
      .single();

    if (error || !job) {
      throw new Error(`MIRROR_PULL_JOB_FAILED:${error?.code ?? "unknown"}`);
    }

    await recordAudit({
      actorId: session.userId,
      actorUsername: session.username,
      action: "ROSTER_MIRROR_PULL",
      targetLabel: "roster",
      details: { jobId: job.id as string, syncNicknames: true },
    });

    const response = jsonOk({
      ok: true,
      jobId: job.id as string,
      status: job.status as string,
      reused: false,
    });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to queue roles & nicknames sync.");
  }
}
