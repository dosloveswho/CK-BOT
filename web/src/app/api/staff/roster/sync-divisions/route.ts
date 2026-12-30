import { recordAudit } from "@/lib/audit";
import { applyRefreshedSessionCookie, requireStaff } from "@/lib/auth";
import { getEnv, SNOWFLAKE_RE } from "@/lib/env";
import { assertSameOrigin, enforceRateLimit, jsonError, jsonOk } from "@/lib/security";
import { getPortalSettings } from "@/lib/settings";
import { getSupabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: true });
    enforceRateLimit(`roster-sync-divisions:${session.userId}`, 4, 60_000, "Please wait a moment before syncing divisions again.");

    const [settings, env] = await Promise.all([getPortalSettings(), Promise.resolve(getEnv())]);
    const configuredDivisions = Array.isArray(settings.divisions_json) ? settings.divisions_json : [];
    if (configuredDivisions.length === 0) {
      const response = jsonOk({ ok: true, queued: 0, message: "No divisions configured." });
      return applyRefreshedSessionCookie(response, session, refreshed);
    }

    const protectedSet = new Set([...env.APPROVED_ROLE_IDS, ...env.DISPLAY_ONLY_ROLE_IDS]);
    const divByName = new Map(configuredDivisions.map((d) => [d.name.toLowerCase(), d]));
    const allPrimaryDivRoleIds = Array.from(
      new Set(
        configuredDivisions
          .map((d) => d.discordRoleId?.trim() || "")
          .filter((id) => id.length > 0 && SNOWFLAKE_RE.test(id) && !protectedSet.has(id)),
      ),
    );
    const allMirrorDivRoleIds = Array.from(
      new Set(
        configuredDivisions
          .map((d) => d.mirrorDiscordRoleId?.trim() || "")
          .filter((id) => id.length > 0 && SNOWFLAKE_RE.test(id)),
      ),
    );

    const supabase = getSupabaseAdmin();
    const { data: members, error } = await supabase
      .from("guild_members_cache")
      .select("user_id,division")
      .not("division", "is", null)
      .limit(1000);

    if (error) {
      throw new Error(`SYNC_DIVISIONS_MEMBERS_FAILED:${error.code ?? "unknown"}`);
    }

    const jobsToInsert: Array<Record<string, unknown>> = [];
    for (const m of (members ?? []) as Array<{ user_id: string; division: string | null }>) {
      const divName = m.division?.trim();
      if (!divName) continue;
      const divConfig = divByName.get(divName.toLowerCase());
      if (!divConfig) continue;

      const rawPrimary = divConfig.discordRoleId?.trim() || null;
      const safePrimary =
        rawPrimary && SNOWFLAKE_RE.test(rawPrimary) && !protectedSet.has(rawPrimary)
          ? rawPrimary
          : null;
      const removePrimary = allPrimaryDivRoleIds.filter((id) => id !== safePrimary);

      const rawMirror = divConfig.mirrorDiscordRoleId?.trim() || null;
      const safeMirror = rawMirror && SNOWFLAKE_RE.test(rawMirror) ? rawMirror : null;
      const removeMirror = allMirrorDivRoleIds.filter((id) => id !== safeMirror);

      if (safePrimary === null && removePrimary.length === 0 && safeMirror === null && removeMirror.length === 0) {
        continue;
      }

      jobsToInsert.push({
        application_id: null,
        role_request_id: null,
        job_type: "DIVISION_ROLE_SYNC",
        status: "PENDING",
        requested_by: session.userId,
        payload: {
          user_id: m.user_id,
          division_name: divConfig.name,
          new_role_id: safePrimary,
          remove_role_ids: removePrimary,
          mirror_new_role_id: safeMirror,
          mirror_remove_role_ids: removeMirror,
          staff_id: session.userId,
          staff_username: session.username,
        },
      });
    }

    if (jobsToInsert.length > 0) {
      const { error: insertErr } = await supabase.from("bot_jobs").insert(jobsToInsert);
      if (insertErr) {
        throw new Error(`SYNC_DIVISIONS_JOBS_FAILED:${insertErr.code ?? "unknown"}`);
      }
    }

    await recordAudit({
      actorId: session.userId,
      actorUsername: session.username,
      action: "ROSTER_DIVISION_RESYNC",
      targetLabel: "divisions",
      details: { queued: jobsToInsert.length },
    });

    const response = jsonOk({ ok: true, queued: jobsToInsert.length });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to queue division role sync.");
  }
}
