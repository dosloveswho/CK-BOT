import { isMissingTableError } from "@/lib/audit";
import { applyRefreshedSessionCookie, requireStaff } from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/security";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { LoaRequestRow, LoaStatus, LoaStatusFilter, StaffLoaListResponse } from "@/lib/types";

export const dynamic = "force-dynamic";

const ALLOWED = new Set<LoaStatusFilter>(["ALL", "PENDING", "APPROVED", "REJECTED", "CANCELLED"]);
const STATUSES: readonly LoaStatus[] = ["PENDING", "APPROVED", "REJECTED", "CANCELLED"];

export async function GET(request: Request) {
  try {
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: false });
    const url = new URL(request.url);
    const raw = (url.searchParams.get("status") ?? "ALL").trim().toUpperCase() as LoaStatusFilter;
    const statusFilter: LoaStatusFilter = ALLOWED.has(raw) ? raw : "ALL";
    const supabase = getSupabaseAdmin();

    let listQuery = supabase
      .from("loa_requests")
      .select("id,user_id,username,start_date,end_date,reason,status,reviewed_by,reviewed_by_username,review_note,reviewed_at,created_at,updated_at")
      .order("created_at", { ascending: false })
      .limit(200);

    if (statusFilter !== "ALL") {
      listQuery = listQuery.eq("status", statusFilter);
    }

    const [listRes, allRes, ...statusRes] = await Promise.all([
      listQuery,
      supabase.from("loa_requests").select("id", { count: "exact", head: true }),
      ...STATUSES.map((s) =>
        supabase.from("loa_requests").select("id", { count: "exact", head: true }).eq("status", s),
      ),
    ]);

    if (listRes.error) {
      if (isMissingTableError(listRes.error)) {
        const empty = jsonOk<StaffLoaListResponse>({
          items: [],
          counts: { ALL: 0, PENDING: 0, APPROVED: 0, REJECTED: 0, CANCELLED: 0 },
        });
        return applyRefreshedSessionCookie(empty, session, refreshed);
      }
      throw new Error(`STAFF_LOA_LIST_FAILED:${listRes.error.code ?? "unknown"}`);
    }

    const counts: Record<LoaStatusFilter, number> = {
      ALL: allRes.count ?? 0,
      PENDING: 0,
      APPROVED: 0,
      REJECTED: 0,
      CANCELLED: 0,
    };
    STATUSES.forEach((s, i) => {
      counts[s] = statusRes[i]?.count ?? 0;
    });

    const response = jsonOk<StaffLoaListResponse>({
      items: (listRes.data ?? []) as LoaRequestRow[],
      counts,
    });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to load leave of absence requests.");
  }
}
