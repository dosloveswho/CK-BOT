import { z } from "zod";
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
import { getPortalSettings } from "@/lib/settings";
import { getSupabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";

const setDivisionSchema = z.object({
  division: z.string().max(60).nullable().optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ userId: string }> },
) {
  try {
    assertSameOrigin(request);
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: true });
    enforceRateLimit(`roster-division:${session.userId}`, 30, 60_000);

    const { userId } = await context.params;
    if (!SNOWFLAKE_RE.test(userId)) {
      throw new HttpError(400, "INVALID_USER_ID", "Invalid Discord user ID.");
    }

    const { division } = await parseJsonBody(request, setDivisionSchema, 2_048);
    const [settings, env] = await Promise.all([getPortalSettings(), Promise.resolve(getEnv())]);
    const configuredDivisions = Array.isArray(settings.divisions_json) ? settings.divisions_json : [];

    const trimmed = division?.trim() || "";
    let newDivisionName: string | null = null;
    let newDivisionRoleId: string | null = null;
    let newMirrorDivisionRoleId: string | null = null;

    if (trimmed.length > 0) {
      const matched = configuredDivisions.find(
        (d) =>
          d.id.toLowerCase() === trimmed.toLowerCase() ||
          d.name.toLowerCase() === trimmed.toLowerCase(),
      );
      if (!matched) {
        throw new HttpError(400, "INVALID_DIVISION", "Selected division is not configured in Staff → Settings.");
      }
      newDivisionName = matched.name;
      newDivisionRoleId = matched.discordRoleId?.trim() || null;
      newMirrorDivisionRoleId = matched.mirrorDiscordRoleId?.trim() || null;
    }

    const supabase = getSupabaseAdmin();
    const { data: member, error: memberErr } = await supabase
      .from("guild_members_cache")
      .select("user_id,username,division")
      .eq("user_id", userId)
      .maybeSingle();

    if (memberErr) {
      throw new Error(`DIVISION_MEMBER_LOOKUP_FAILED:${memberErr.code ?? "unknown"}`);
    }
    if (!member) {
      throw new HttpError(404, "MEMBER_NOT_FOUND", "Member not found in synced roster cache.");
    }

    const prevDivision = (member as { division?: string | null }).division ?? null;
    const { error: updateErr } = await supabase
      .from("guild_members_cache")
      .update({ division: newDivisionName })
      .eq("user_id", userId);

    if (updateErr) {
      throw new Error(`DIVISION_UPDATE_FAILED:${updateErr.code ?? "unknown"}`);
    }

    // Queue Discord division role sync only for non-protected roles.
    const protectedSet = new Set([...env.APPROVED_ROLE_IDS, ...env.DISPLAY_ONLY_ROLE_IDS]);
    const safeNewRoleId =
      newDivisionRoleId && SNOWFLAKE_RE.test(newDivisionRoleId) && !protectedSet.has(newDivisionRoleId)
        ? newDivisionRoleId
        : null;
    const removeRoleIds = Array.from(
      new Set(
        configuredDivisions
          .map((d) => d.discordRoleId?.trim() || "")
          .filter(
            (id) =>
              id.length > 0 &&
              SNOWFLAKE_RE.test(id) &&
              id !== safeNewRoleId &&
              !protectedSet.has(id),
          ),
      ),
    );

    const safeMirrorNewRoleId =
      newMirrorDivisionRoleId && SNOWFLAKE_RE.test(newMirrorDivisionRoleId)
        ? newMirrorDivisionRoleId
        : null;
    const mirrorRemoveRoleIds = Array.from(
      new Set(
        configuredDivisions
          .map((d) => d.mirrorDiscordRoleId?.trim() || "")
          .filter((id) => id.length > 0 && SNOWFLAKE_RE.test(id) && id !== safeMirrorNewRoleId),
      ),
    );

    let jobId: string | null = null;
    if (
      prevDivision !== newDivisionName &&
      (safeNewRoleId !== null ||
        removeRoleIds.length > 0 ||
        safeMirrorNewRoleId !== null ||
        mirrorRemoveRoleIds.length > 0)
    ) {
      const { data: job, error: jobErr } = await supabase
        .from("bot_jobs")
        .insert({
          application_id: null,
          role_request_id: null,
          job_type: "DIVISION_ROLE_SYNC",
          status: "PENDING",
          requested_by: session.userId,
          payload: {
            user_id: userId,
            division_name: newDivisionName ?? "None",
            new_role_id: safeNewRoleId,
            remove_role_ids: removeRoleIds,
            mirror_new_role_id: safeMirrorNewRoleId,
            mirror_remove_role_ids: mirrorRemoveRoleIds,
            staff_id: session.userId,
            staff_username: session.username,
          },
        })
        .select("id")
        .single();

      if (jobErr) {
        throw new Error(`DIVISION_JOB_FAILED:${jobErr.code ?? "unknown"}`);
      }
      jobId = (job?.id as string | undefined) ?? null;
    }

    await recordAudit({
      actorId: session.userId,
      actorUsername: session.username,
      action: "ROSTER_DIVISION",
      targetUserId: userId,
      targetLabel: typeof member.username === "string" ? member.username : userId,
      details: { prevDivision, newDivision: newDivisionName },
    });

    const response = jsonOk({ ok: true, division: newDivisionName, jobId });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to update member division.");
  }
}
