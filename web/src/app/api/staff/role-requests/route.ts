import { applyRefreshedSessionCookie, requireStaff } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { jsonError, jsonOk } from "@/lib/security";
import { getSupabaseAdmin } from "@/lib/supabase";
import type {
  BotJobRow,
  GuildRoleCacheRow,
  RoleRequestRow,
  RoleRequestStatusFilter,
  StaffRoleRequestCounts,
  StaffRoleRequestsListResponse,
} from "@/lib/types";

export const dynamic = "force-dynamic";

const ALLOWED_FILTERS = new Set<RoleRequestStatusFilter>(["ALL", "PENDING", "APPROVED", "REJECTED"]);

export async function GET(request: Request) {
  try {
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: false });
    const url = new URL(request.url);
    const rawStatus = (url.searchParams.get("status") ?? "ALL").trim().toUpperCase() as RoleRequestStatusFilter;
    const statusFilter: RoleRequestStatusFilter = ALLOWED_FILTERS.has(rawStatus) ? rawStatus : "ALL";

    const env = getEnv();
    const allowlistSet = new Set(env.APPROVED_ROLE_IDS);
    const supabase = getSupabaseAdmin();

    let listQuery = supabase
      .from("role_requests")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(100);
    if (statusFilter !== "ALL") {
      listQuery = listQuery.eq("status", statusFilter);
    }

    const [listRes, allCountRes, pendingCountRes, approvedCountRes, rejectedCountRes, rolesRes] =
      await Promise.all([
        listQuery,
        supabase.from("role_requests").select("id", { count: "exact", head: true }),
        supabase.from("role_requests").select("id", { count: "exact", head: true }).eq("status", "PENDING"),
        supabase.from("role_requests").select("id", { count: "exact", head: true }).eq("status", "APPROVED"),
        supabase.from("role_requests").select("id", { count: "exact", head: true }).eq("status", "REJECTED"),
        supabase
          .from("guild_roles_cache")
          .select("*")
          .eq("allowlisted", true)
          .order("position", { ascending: false })
          .order("name", { ascending: true }),
      ]);

    if (listRes.error) {
      throw new Error(`ROLE_REQUESTS_LIST_FAILED:${listRes.error.code ?? "unknown"}`);
    }
    if (rolesRes.error) {
      throw new Error(`ROLE_CACHE_LIST_FAILED:${rolesRes.error.code ?? "unknown"}`);
    }

    const rows = (listRes.data ?? []) as RoleRequestRow[];
    const reqIds = rows.map((r) => r.id);

    const latestJobByRequestId = new Map<string, BotJobRow>();
    if (reqIds.length > 0) {
      const jobsRes = await supabase
        .from("bot_jobs")
        .select("*")
        .in("role_request_id", reqIds)
        .order("created_at", { ascending: false });

      if (jobsRes.error) {
        throw new Error(`ROLE_REQUEST_JOBS_FAILED:${jobsRes.error.code ?? "unknown"}`);
      }

      for (const job of (jobsRes.data ?? []) as BotJobRow[]) {
        if (job.role_request_id && !latestJobByRequestId.has(job.role_request_id)) {
          latestJobByRequestId.set(job.role_request_id, job);
        }
      }
    }

    const counts: StaffRoleRequestCounts = {
      ALL: allCountRes.count ?? 0,
      PENDING: pendingCountRes.count ?? 0,
      APPROVED: approvedCountRes.count ?? 0,
      REJECTED: rejectedCountRes.count ?? 0,
    };

    const cachedRoles = (rolesRes.data ?? []) as GuildRoleCacheRow[];
    const allowlistedRoles =
      allowlistSet.size === 0 ? [] : cachedRoles.filter((role) => allowlistSet.has(role.role_id));

    const response = jsonOk<StaffRoleRequestsListResponse>({
      items: rows.map((row) => ({
        ...row,
        latestJob: latestJobByRequestId.get(row.id) ?? null,
      })),
      counts,
      allowlistedRoles,
    });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to load role requests.");
  }
}
