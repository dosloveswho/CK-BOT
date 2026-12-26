import { applyRefreshedSessionCookie, requireGuildMember } from "@/lib/auth";
import { fetchGuildMember } from "@/lib/discord";
import { getEnv } from "@/lib/env";
import {
  assertSameOrigin,
  enforceRateLimit,
  getClientIp,
  HttpError,
  jsonError,
  jsonOk,
  parseJsonBody,
} from "@/lib/security";
import { getSupabaseAdmin, isUniqueViolation } from "@/lib/supabase";
import type { GuildRoleCacheRow, RoleRequestRow } from "@/lib/types";
import { submitRoleRequestSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);

    const ip = getClientIp(request);
    enforceRateLimit(`role-req-ip:${ip}`, 10, 60_000);

    const { session, refreshed } = await requireGuildMember(request, { forceRefresh: true });
    enforceRateLimit(`role-req-user:${session.userId}`, 5, 60_000);

    const input = await parseJsonBody(request, submitRoleRequestSchema, 8_192);
    const env = getEnv();

    if (env.APPROVED_ROLE_IDS.length === 0) {
      throw new HttpError(403, "APPROVED_ROLES_UNCONFIGURED", "No requestable roles are currently configured.");
    }
    if (!env.APPROVED_ROLE_IDS.includes(input.requestedRoleId)) {
      throw new HttpError(403, "ROLE_NOT_ALLOWLISTED", "The requested role is not available.");
    }

    const supabase = getSupabaseAdmin();
    const [memberRes, rolesRes, appRes] = await Promise.all([
      fetchGuildMember(session.accessToken, env.DISCORD_GUILD_ID),
      supabase
        .from("guild_roles_cache")
        .select("*")
        .eq("allowlisted", true)
        .order("position", { ascending: false }),
      supabase
        .from("applications")
        .select("id")
        .eq("user_id", session.userId)
        .eq("status", "APPROVED")
        .is("deleted_at", null)
        .order("reviewed_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

    if (!memberRes.ok) {
      if (memberRes.status === 401) {
        throw new HttpError(401, "DISCORD_TOKEN_EXPIRED", "Your Discord session expired. Please sign in again.");
      }
      throw new HttpError(503, "DISCORD_UNAVAILABLE", "Could not verify your current Discord roles. Please try again.");
    }
    if (!memberRes.isMember) {
      throw new HttpError(403, "NOT_GUILD_MEMBER", "You must be in the Discord server to request a role.");
    }
    if (rolesRes.error) {
      throw new Error(`ROLE_CACHE_FETCH_FAILED:${rolesRes.error.code ?? "unknown"}`);
    }

    if (memberRes.roles.includes(input.requestedRoleId)) {
      throw new HttpError(409, "ALREADY_HAS_ROLE", "You already have that role on Discord.");
    }

    const cachedRoles = (rolesRes.data ?? []) as GuildRoleCacheRow[];
    const roleMap = new Map(cachedRoles.map((r) => [r.role_id, r]));
    const targetRole = roleMap.get(input.requestedRoleId);
    const requestedRoleName = targetRole?.name?.trim() || `Role ${input.requestedRoleId}`;

    // Pick highest-position currently held allowlisted role as snapshot.
    const currentRole =
      cachedRoles.find((r) => env.APPROVED_ROLE_IDS.includes(r.role_id) && memberRes.roles.includes(r.role_id)) ?? null;

    const { data, error } = await supabase.rpc("submit_role_request", {
      p_user_id: session.userId,
      p_username: session.username,
      p_application_id: appRes.data?.id ?? null,
      p_current_role_id: currentRole?.role_id ?? null,
      p_current_role_name: currentRole?.name ?? null,
      p_requested_role_id: input.requestedRoleId,
      p_requested_role_name: requestedRoleName,
      p_reason: input.reason,
    });

    if (error) {
      if (isUniqueViolation(error)) {
        throw new HttpError(
          409,
          "ACTIVE_REQUEST_EXISTS",
          "You already have a pending role request. Please wait for staff review.",
        );
      }
      throw new Error(`SUBMIT_ROLE_REQUEST_RPC_FAILED:${error.code ?? "unknown"}`);
    }

    const row = (Array.isArray(data) ? data[0] : data) as RoleRequestRow | null | undefined;
    if (!row || !row.id) {
      throw new Error("SUBMIT_ROLE_REQUEST_EMPTY");
    }

    const response = jsonOk<{ request: RoleRequestRow }>({ request: row }, 201);
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to submit role request.");
  }
}
