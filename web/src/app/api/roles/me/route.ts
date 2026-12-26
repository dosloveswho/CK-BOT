import { applyRefreshedSessionCookie, requireAuth } from "@/lib/auth";
import { evaluateFactionRole, evaluateStaffRoles, fetchGuildMember } from "@/lib/discord";
import { getEnv } from "@/lib/env";
import { jsonError, jsonOk } from "@/lib/security";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { GuildRoleCacheRow, RoleRequestRow, RolesMeResponse, StaffActionRow } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const session = await requireAuth(request);
    const env = getEnv();
    const allowlistSet = new Set(env.APPROVED_ROLE_IDS);
    const supabase = getSupabaseAdmin();

    const [memberRes, rolesRes, reqRes, approvedAppRes] = await Promise.all([
      fetchGuildMember(session.accessToken, env.DISCORD_GUILD_ID),
      supabase
        .from("guild_roles_cache")
        .select("*")
        .order("position", { ascending: false })
        .order("name", { ascending: true }),
      supabase
        .from("role_requests")
        .select("*")
        .eq("user_id", session.userId)
        .order("created_at", { ascending: false })
        .limit(20),
      supabase
        .from("applications")
        .select("id,character_name,reviewed_at,agreement_version,agreement_timestamp")
        .eq("user_id", session.userId)
        .eq("status", "APPROVED")
        .is("deleted_at", null)
        .order("reviewed_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

    if (rolesRes.error) {
      throw new Error(`ROLE_CACHE_FETCH_FAILED:${rolesRes.error.code ?? "unknown"}`);
    }
    if (reqRes.error) {
      throw new Error(`ROLE_REQUESTS_ME_FAILED:${reqRes.error.code ?? "unknown"}`);
    }

    const cachedRoles = (rolesRes.data ?? []) as GuildRoleCacheRow[];
    const allowlistedRoles =
      allowlistSet.size === 0
        ? []
        : cachedRoles.filter((role) => role.allowlisted && allowlistSet.has(role.role_id));
    const displayRoles = cachedRoles.filter((role) =>
      role.allowlisted ? allowlistSet.has(role.role_id) : true,
    );

    const isGuildMember = memberRes.ok ? memberRes.isMember : session.isGuildMember;
    const memberRoleIds = new Set(memberRes.ok && memberRes.isMember ? memberRes.roles : []);
    const currentRoles = displayRoles.filter((role) => memberRoleIds.has(role.role_id));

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

    let rankHistory: StaffActionRow[] = [];
    const approvedApp = approvedAppRes.data as {
      id: string;
      character_name: string | null;
      reviewed_at: string | null;
      agreement_version: string | null;
      agreement_timestamp: string | null;
    } | null;

    if (approvedApp?.id) {
      const historyRes = await supabase
        .from("staff_actions")
        .select("id,application_id,staff_id,staff_username,action,reason,metadata,created_at")
        .eq("application_id", approvedApp.id)
        .in("action", ["APPROVED", "PROMOTED", "ROLE_REQUEST_APPROVED", "CK"])
        .order("created_at", { ascending: false })
        .limit(30);
      if (!historyRes.error && historyRes.data) {
        rankHistory = historyRes.data as StaffActionRow[];
      }
    }

    const response = jsonOk<RolesMeResponse>({
      isGuildMember,
      currentRoles,
      allowlistedRoles,
      activeRequest,
      pastRequests,
      approvedDossier: approvedApp
        ? {
            applicationId: approvedApp.id,
            characterName: approvedApp.character_name,
            approvedAt: approvedApp.reviewed_at,
            agreementVersion: approvedApp.agreement_version,
            agreementTimestamp: approvedApp.agreement_timestamp,
          }
        : null,
      rankHistory,
    });
    return applyRefreshedSessionCookie(response, updatedSession, memberRes.ok);
  } catch (err) {
    return jsonError(err, "Failed to load role information.");
  }
}
