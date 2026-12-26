import { applyRefreshedSessionCookie, requireAuth } from "@/lib/auth";
import { evaluateFactionRole, evaluateStaffRoles, fetchGuildMember } from "@/lib/discord";
import { getEnv } from "@/lib/env";
import { jsonError, jsonOk } from "@/lib/security";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { GuildRoleCacheRow, RoleRequestRow, RolesMeResponse } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const session = await requireAuth(request);
    const env = getEnv();
    const allowlistSet = new Set(env.APPROVED_ROLE_IDS);
    const supabase = getSupabaseAdmin();

    const [memberRes, rolesRes, reqRes] = await Promise.all([
      fetchGuildMember(session.accessToken, env.DISCORD_GUILD_ID),
      supabase
        .from("guild_roles_cache")
        .select("*")
        .eq("allowlisted", true)
        .order("position", { ascending: false })
        .order("name", { ascending: true }),
      supabase
        .from("role_requests")
        .select("*")
        .eq("user_id", session.userId)
        .order("created_at", { ascending: false })
        .limit(20),
    ]);

    if (rolesRes.error) {
      throw new Error(`ROLE_CACHE_FETCH_FAILED:${rolesRes.error.code ?? "unknown"}`);
    }
    if (reqRes.error) {
      throw new Error(`ROLE_REQUESTS_ME_FAILED:${reqRes.error.code ?? "unknown"}`);
    }

    const cachedRoles = (rolesRes.data ?? []) as GuildRoleCacheRow[];
    const allowlistedRoles =
      allowlistSet.size === 0 ? [] : cachedRoles.filter((role) => allowlistSet.has(role.role_id));

    const isGuildMember = memberRes.ok ? memberRes.isMember : session.isGuildMember;
    const memberRoleIds = new Set(memberRes.ok && memberRes.isMember ? memberRes.roles : []);
    const currentRoles = allowlistedRoles.filter((role) => memberRoleIds.has(role.role_id));

    const updatedSession = memberRes.ok
      ? {
          ...session,
          isGuildMember: memberRes.isMember,
          isStaff: memberRes.isMember ? evaluateStaffRoles(memberRes.roles) : false,
          hasFactionRole: memberRes.isMember ? evaluateFactionRole(memberRes.roles) : false,
          rolesCheckedAt: Date.now(),
        }
      : session;

    const requests = (reqRes.data ?? []) as RoleRequestRow[];
    const activeRequest = requests.find((r) => r.status === "PENDING") ?? null;
    const pastRequests = requests.filter((r) => r.id !== activeRequest?.id);

    const response = jsonOk<RolesMeResponse>({
      isGuildMember,
      currentRoles,
      allowlistedRoles,
      activeRequest,
      pastRequests,
    });
    return applyRefreshedSessionCookie(response, updatedSession, memberRes.ok);
  } catch (err) {
    return jsonError(err, "Failed to load role information.");
  }
}
