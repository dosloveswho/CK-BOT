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

    let listQuery = supabase
      .from("applications")
      .select("*", { count: "exact" })
      .order("created_at", { ascending: false })
      .range(from, to);

    if (query.status !== "ALL") {
      listQuery = listQuery.eq("status", query.status);
    }

    if (searchTerm.length > 0) {
      listQuery = listQuery.or(
        `character_name.ilike.*${searchTerm}*,username.ilike.*${searchTerm}*,user_id.ilike.*${searchTerm}*`,
      );
    }

    const [listRes, allCountRes, ...statusCountRes] = await Promise.all([
      listQuery,
      supabase.from("applications").select("id", { count: "exact", head: true }),
      ...ALL_STATUSES.map((status) =>
        supabase
          .from("applications")
          .select("id", { count: "exact", head: true })
          .eq("status", status),
      ),
    ]);

    if (listRes.error) {
      throw new Error(`STAFF_LIST_QUERY_FAILED:${listRes.error.code ?? "unknown"}`);
    }

    const rows = (listRes.data ?? []) as ApplicationRow[];
    const total = listRes.count ?? 0;
    const totalPages = Math.max(1, Math.ceil(total / query.pageSize));

    const latestJobByAppId = new Map<string, BotJobRow>();
    if (rows.length > 0) {
      const appIds = rows.map((row) => row.id);
      const jobsRes = await supabase
        .from("bot_jobs")
        .select("*")
        .in("application_id", appIds)
        .order("created_at", { ascending: false })
        .limit(Math.min(500, appIds.length * 10));

      if (jobsRes.error) {
        throw new Error(`STAFF_LIST_JOBS_FAILED:${jobsRes.error.code ?? "unknown"}`);
      }

      for (const job of (jobsRes.data ?? []) as BotJobRow[]) {
        if (job.application_id && !latestJobByAppId.has(job.application_id)) {
          latestJobByAppId.set(job.application_id, job);
        }
      }
    }

    const items: StaffApplicationListItem[] = rows.map((row) => ({
      ...row,
      latestJob: latestJobByAppId.get(row.id) ?? null,
    }));

    const counts: StaffApplicationStatusCounts = {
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
