import { buildDiscordAvatarUrl } from "@/lib/discord";
import { getEnv } from "@/lib/env";
import { jsonOk, jsonError } from "@/lib/security";
import { getPortalSettings } from "@/lib/settings";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { GuildMemberCacheRow, GuildRoleCacheRow } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const settings = await getPortalSettings();
    if (!settings.public_roster_enabled) {
      return jsonOk({ enabled: false, members: [], roles: [], divisions: [] });
    }

    const env = getEnv();
    const allowlistSet = new Set(env.APPROVED_ROLE_IDS);
    const supabase = getSupabaseAdmin();

    const [membersRes, rolesRes] = await Promise.all([
      supabase
        .from("guild_members_cache")
        .select("user_id,username,global_name,nickname,avatar,highest_role_id,highest_role_name,division,joined_at")
        .not("highest_role_id", "is", null)
        .order("joined_at", { ascending: true }),
      supabase
        .from("guild_roles_cache")
        .select("role_id,name,color,position,allowlisted")
        .order("position", { ascending: false }),
    ]);

    if (membersRes.error || rolesRes.error) {
      return jsonOk({ enabled: true, members: [], roles: [], divisions: [] });
    }

    const roles = ((rolesRes.data ?? []) as GuildRoleCacheRow[]).filter((r) =>
      !r.allowlisted ? true : allowlistSet.size === 0 ? true : allowlistSet.has(r.role_id),
    );
    const posMap = new Map(roles.map((r) => [r.role_id, r.position]));
    const publicDivisions = (Array.isArray(settings.divisions_json) ? settings.divisions_json : []).map((d) => ({
      id: d.id,
      name: d.name,
      color: d.color,
    }));

    const members = ((membersRes.data ?? []) as GuildMemberCacheRow[])
      .map((m) => ({
        userId: m.user_id,
        displayName: m.nickname || m.global_name || m.username,
        avatarUrl: buildDiscordAvatarUrl(m.user_id, m.avatar),
        roleId: m.highest_role_id,
        roleName: m.highest_role_name,
        division: m.division ?? null,
        joinedAt: m.joined_at,
      }))
      .sort((a, b) => {
        const pa = a.roleId ? (posMap.get(a.roleId) ?? 0) : -1;
        const pb = b.roleId ? (posMap.get(b.roleId) ?? 0) : -1;
        if (pb !== pa) return pb - pa;
        return a.displayName.localeCompare(b.displayName);
      });

    const response = jsonOk({ enabled: true, members, roles, divisions: publicDivisions });
    response.headers.set("Cache-Control", "public, s-maxage=30, stale-while-revalidate=60");
    return response;
  } catch (err) {
    return jsonError(err, "Failed to load public roster.");
  }
}
