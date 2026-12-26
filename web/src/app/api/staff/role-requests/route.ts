import { applyRefreshedSessionCookie, requireStaff } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { sanitizePostgrestSearchTerm } from "@/lib/formatting";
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
const ROLE_REQ_JOB_COLUMNS =
  "id,application_id,role_request_id,job_type,status,last_error,created_at,completed_at";

export async function GET(request: Request) {
  try {
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: false });
    const url = new URL(request.url);
    const rawStatus = (url.searchParams.get("status") ?? "ALL").trim().toUpperCase() as RoleRequestStatusFilter;
    const statusFilter: RoleRequestStatusFilter = ALLOWED_FILTERS.has(rawStatus) ? rawStatus : "ALL";
    const searchTerm = sanitizePostgrestSearchTerm(url.searchParams.get("q") ?? "");

    const rawPage = url.searchParams.get("page");
    const rawPageSize = url.searchParams.get("pageSize");
    const isPaged = rawPage !== null || rawPageSize !== null;
    const page = rawPage ? Math.max(1, Math.min(10_000, Math.floor(Number(rawPage) || 1))) : 1;
    const pageSize = rawPageSize ? Math.max(1, Math.min(100, Math.floor(Number(rawPageSize) || 25))) : 100;

    const env = getEnv();
    const allowlistSet = new Set(env.APPROVED_ROLE_IDS);
    const supabase = getSupabaseAdmin();

    let listQuery = supabase
      .from("role_requests")
      .select("*", isPaged ? { count: "exact" } : undefined)
      .order("created_at", { ascending: false });

    if (statusFilter !== "ALL") {
      listQuery = listQuery.eq("status", statusFilter);
    }

    if (searchTerm.length > 0) {
      listQuery = listQuery.or(
        `username.ilike.*${searchTerm}*,user_id.ilike.*${searchTerm}*,requested_role_name.ilike.*${searchTerm}*,current_role_name.ilike.*${searchTerm}*,reason.ilike.*${searchTerm}*`,
      );
    }

    if (isPaged) {
      const from = (page - 1) * pageSize;
      listQuery = listQuery.range(from, from + pageSize - 1);
    } else {
      listQuery = listQuery.limit(100);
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
          .select("role_id,name,color,position,allowlisted,updated_at")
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
        .select(ROLE_REQ_JOB_COLUMNS)
        .in("role_request_id", reqIds)
        .order("created_at", { ascending: false })
        .limit(Math.min(500, reqIds.length * 5));

      if (jobsRes.error) {
        throw new Error(`ROLE_REQUEST_JOBS_FAILED:${jobsRes.error.code ?? "unknown"}`);
      }

      for (const job of (jobsRes.data ?? []) as unknown as BotJobRow[]) {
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

    const total = isPaged ? (listRes.count ?? rows.length) : rows.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));

    const response = jsonOk<StaffRoleRequestsListResponse>({
      items: rows.map((row) => ({
        ...row,
        latestJob: latestJobByRequestId.get(row.id) ?? null,
      })),
      counts,
      allowlistedRoles,
      total,
      page,
      totalPages,
    });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to load role requests.");
  }
}
