import { applyRefreshedSessionCookie, requireStaff } from "@/lib/auth";
import { sanitizePostgrestSearchTerm } from "@/lib/formatting";
import { jsonError, jsonOk } from "@/lib/security";
import { getSupabaseAdmin } from "@/lib/supabase";
import type {
  ApplicationRow,
  ApplicationStatus,
  BotJobRow,
  StaffApplicationListItem,
  StaffApplicationsListResponse,
  StaffApplicationStatusCounts,
} from "@/lib/types";
import { staffListQuerySchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

const ALL_STATUSES: readonly ApplicationStatus[] = [
  "PENDING",
  "APPROVED",
  "REJECTED",
  "CK",
  "DECLINED",
  "ORPHANED",
] as const;

// Explicit summary projection (omits multi-KB essay text fields from queue list payloads).
const STAFF_APP_LIST_COLUMNS = [
  "id",
  "user_id",
  "username",
  "character_name",
  "character_age",
  "ooc_age",
  "agreement_accepted",
  "agreement_version",
  "status",
  "reviewed_by",
  "reviewed_at",
  "assigned_role_id",
  "ck_by",
  "ck_at",
  "interview_thread_id",
  "submitted_at",
  "deleted_at",
  "created_at",
  "updated_at",
].join(",");

const BOT_JOB_SUMMARY_COLUMNS =
  "id,application_id,role_request_id,job_type,status,last_error,created_at,completed_at";

interface DashboardStatsRpc {
  total_applications?: number;
  pending_applications?: number;
  approved_count?: number;
  rejected_count?: number;
  ck_count?: number;
  declined_count?: number;
  orphaned_count?: number;
}

export async function GET(request: Request) {
  try {
    const { session, refreshed } = await requireStaff(request);
    const url = new URL(request.url);
    const query = staffListQuerySchema.parse({
      status: url.searchParams.get("status") ?? undefined,
      q: url.searchParams.get("q") ?? undefined,
      page: url.searchParams.get("page") ?? undefined,
      pageSize: url.searchParams.get("pageSize") ?? undefined,
    });

    const supabase = getSupabaseAdmin();
    const searchTerm = sanitizePostgrestSearchTerm(query.q);
    const from = (query.page - 1) * query.pageSize;
    const to = from + query.pageSize - 1;

    const sortParam = (url.searchParams.get("sort") ?? "newest").trim().toLowerCase();
    const ascending = sortParam === "oldest";

    let listQuery = supabase
      .from("applications")
      .select(STAFF_APP_LIST_COLUMNS, { count: "exact" })
      .is("deleted_at", null)
      .order("created_at", { ascending })
      .range(from, to);

    if (query.status !== "ALL") {
      listQuery = listQuery.eq("status", query.status);
    }

    if (searchTerm.length > 0) {
      listQuery = listQuery.or(
        `character_name.ilike.*${searchTerm}*,username.ilike.*${searchTerm}*,user_id.ilike.*${searchTerm}*`,
      );
    }

    const [listRes, statsRpcRes] = await Promise.all([
      listQuery,
      supabase.rpc("get_staff_dashboard_stats"),
    ]);

    if (listRes.error) {
      throw new Error(`STAFF_LIST_QUERY_FAILED:${listRes.error.code ?? "unknown"}`);
    }

    const rows = (listRes.data ?? []) as unknown as ApplicationRow[];
    const total = listRes.count ?? 0;
    const totalPages = Math.max(1, Math.ceil(total / query.pageSize));

    let counts: StaffApplicationStatusCounts;
    if (!statsRpcRes.error && statsRpcRes.data && typeof statsRpcRes.data === "object") {
      const s = statsRpcRes.data as DashboardStatsRpc;
      counts = {
        ALL: Number(s.total_applications ?? 0),
        PENDING: Number(s.pending_applications ?? 0),
        APPROVED: Number(s.approved_count ?? 0),
        REJECTED: Number(s.rejected_count ?? 0),
        CK: Number(s.ck_count ?? 0),
        DECLINED: Number(s.declined_count ?? 0),
        ORPHANED: Number(s.orphaned_count ?? 0),
      };
    } else {
      // Fallback before Migration 006 installs get_staff_dashboard_stats().
      const [allCountRes, ...statusCountRes] = await Promise.all([
        supabase.from("applications").select("id", { count: "exact", head: true }).is("deleted_at", null),
        ...ALL_STATUSES.map((status) =>
          supabase
            .from("applications")
            .select("id", { count: "exact", head: true })
            .is("deleted_at", null)
            .eq("status", status),
        ),
      ]);
      counts = {
        ALL: allCountRes.count ?? 0,
        PENDING: 0,
        APPROVED: 0,
        REJECTED: 0,
        CK: 0,
        DECLINED: 0,
        ORPHANED: 0,
      };
      ALL_STATUSES.forEach((status, idx) => {
        counts[status] = statusCountRes[idx]?.count ?? 0;
      });
    }

    const latestJobByAppId = new Map<string, BotJobRow>();
    if (rows.length > 0) {
      const appIds = rows.map((row) => row.id);
      const jobsRes = await supabase
        .from("bot_jobs")
        .select(BOT_JOB_SUMMARY_COLUMNS)
        .in("application_id", appIds)
        .order("created_at", { ascending: false })
        .limit(Math.min(500, appIds.length * 10));

      if (jobsRes.error) {
        throw new Error(`STAFF_LIST_JOBS_FAILED:${jobsRes.error.code ?? "unknown"}`);
      }

      for (const job of (jobsRes.data ?? []) as unknown as BotJobRow[]) {
        if (job.application_id && !latestJobByAppId.has(job.application_id)) {
          latestJobByAppId.set(job.application_id, job);
        }
      }
    }

    const items: StaffApplicationListItem[] = rows.map((row) => ({
      ...row,
      latestJob: latestJobByAppId.get(row.id) ?? null,
    }));

    const response = jsonOk<StaffApplicationsListResponse>({
      items,
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages,
      hasMore: query.page < totalPages,
      counts,
    });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to load applications.");
  }
}
