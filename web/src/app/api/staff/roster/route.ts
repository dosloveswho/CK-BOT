import { applyRefreshedSessionCookie, requireStaff } from "@/lib/auth";
import { buildDiscordAvatarUrl } from "@/lib/discord";
import { getEnv } from "@/lib/env";
import { jsonError, jsonOk } from "@/lib/security";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { BotJobRow, GuildMemberCacheRow, GuildRoleCacheRow, RosterMemberItem } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: false });
    const env = getEnv();
    const allowlistSet = new Set(env.APPROVED_ROLE_IDS);
    const supabase = getSupabaseAdmin();

    const [membersRes, rolesRes, appsRes, jobsRes] = await Promise.all([
      supabase
        .from("guild_members_cache")
        .select("*")
        .not("highest_role_id", "is", null)
        .order("joined_at", { ascending: true }),
      supabase
        .from("guild_roles_cache")
        .select("*")
        .order("position", { ascending: false })
        .order("name", { ascending: true }),
      supabase
        .from("applications")
        .select("id,user_id,character_name,status")
        .eq("status", "APPROVED")
        .is("deleted_at", null)
        .order("reviewed_at", { ascending: false }),
      supabase
        .from("bot_jobs")
        .select("*")
        .in("job_type", ["DIRECT_ROLE_SYNC", "DIRECT_CK_SYNC", "ROLE_CHANGE_SYNC"])
        .order("created_at", { ascending: false })
        .limit(200),
    ]);

    if (membersRes.error) {
      throw new Error(`ROSTER_MEMBERS_FAILED:${membersRes.error.code ?? "unknown"}`);
    }
    if (rolesRes.error) {
      throw new Error(`ROSTER_ROLES_FAILED:${rolesRes.error.code ?? "unknown"}`);
    }

    const cachedRoles = (rolesRes.data ?? []) as GuildRoleCacheRow[];
    const allowlistedRoles =
      allowlistSet.size === 0
        ? []
        : cachedRoles.filter((r) => r.allowlisted && allowlistSet.has(r.role_id));
    const displayRoles = cachedRoles.filter((r) => r.allowlisted ? allowlistSet.has(r.role_id) : true);
    const rolePosMap = new Map(displayRoles.map((r) => [r.role_id, r.position]));

    const latestAppByUser = new Map<string, { id: string; character_name: string | null }>();
    for (const app of (appsRes.data ?? []) as Array<{ id: string; user_id: string; character_name: string | null }>) {
      if (!latestAppByUser.has(app.user_id)) {
        latestAppByUser.set(app.user_id, { id: app.id, character_name: app.character_name });
      }
    }

    const latestJobByUser = new Map<string, BotJobRow>();
    for (const job of (jobsRes.data ?? []) as BotJobRow[]) {
      const uid = typeof job.payload?.user_id === "string" ? job.payload.user_id : null;
      if (uid && !latestJobByUser.has(uid)) {
        latestJobByUser.set(uid, job);
      }
    }

    const members: RosterMemberItem[] = ((membersRes.data ?? []) as GuildMemberCacheRow[])
      .map((m) => {
        const app = latestAppByUser.get(m.user_id);
        return {
          ...m,
          role_ids: Array.isArray(m.role_ids) ? m.role_ids : [],
          avatarUrl: buildDiscordAvatarUrl(m.user_id, m.avatar),
          applicationId: app?.id ?? null,
          characterName: m.nickname || m.global_name || app?.character_name || null,
          latestJob: latestJobByUser.get(m.user_id) ?? null,
        };
      })
      .sort((a, b) => {
        const pa = a.highest_role_id ? (rolePosMap.get(a.highest_role_id) ?? 0) : -1;
        const pb = b.highest_role_id ? (rolePosMap.get(b.highest_role_id) ?? 0) : -1;
        if (pb !== pa) return pb - pa;
        return (a.characterName || a.global_name || a.username).localeCompare(
          b.characterName || b.global_name || b.username,
        );
      });

    const response = jsonOk({ members, allowlistedRoles, displayRoles });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to load faction roster.");
  }
}
