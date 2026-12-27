import { isMissingTableError } from "@/lib/audit";
import { applyRefreshedSessionCookie, requireStaff } from "@/lib/auth";
import { sanitizePostgrestSearchTerm } from "@/lib/formatting";
import { jsonError, jsonOk } from "@/lib/security";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { AuditLogRow, AuditLogsListResponse } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: false });
    const url = new URL(request.url);

    const actor = sanitizePostgrestSearchTerm(url.searchParams.get("actor") ?? "");
    const target = sanitizePostgrestSearchTerm(url.searchParams.get("target") ?? "");
    const action = (url.searchParams.get("action") ?? "").trim().toUpperCase().slice(0, 64);
    const q = sanitizePostgrestSearchTerm(url.searchParams.get("q") ?? "");
    const page = Math.max(1, Math.min(10_000, Math.floor(Number(url.searchParams.get("page")) || 1)));
    const pageSize = Math.max(1, Math.min(100, Math.floor(Number(url.searchParams.get("pageSize")) || 25)));
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    const supabase = getSupabaseAdmin();
    let listQuery = supabase
      .from("audit_log")
      .select("id,actor_id,actor_username,action,target_user_id,target_label,details,created_at", {
        count: "exact",
      })
      .order("created_at", { ascending: false })
      .range(from, to);

    if (action && action !== "ALL") {
      listQuery = listQuery.eq("action", action);
    }
    if (actor) {
      listQuery = listQuery.or(`actor_username.ilike.*${actor}*,actor_id.ilike.*${actor}*`);
    }
    if (target) {
      listQuery = listQuery.or(`target_user_id.ilike.*${target}*,target_label.ilike.*${target}*`);
    }
    if (q) {
      listQuery = listQuery.or(
        `actor_username.ilike.*${q}*,target_label.ilike.*${q}*,target_user_id.ilike.*${q}*,action.ilike.*${q}*`,
      );
    }

    const [listRes, actionsRes] = await Promise.all([
      listQuery,
      supabase
        .from("audit_log")
        .select("action")
        .order("created_at", { ascending: false })
        .limit(500),
    ]);

    if (listRes.error) {
      if (isMissingTableError(listRes.error)) {
        const empty = jsonOk<AuditLogsListResponse>({
          items: [],
          page,
          pageSize,
          total: 0,
          totalPages: 1,
          actions: [],
        });
        return applyRefreshedSessionCookie(empty, session, refreshed);
      }
      throw new Error(`AUDIT_LOG_LIST_FAILED:${listRes.error.code ?? "unknown"}`);
    }

    const actionsSet = new Set<string>();
    if (!actionsRes.error && Array.isArray(actionsRes.data)) {
      for (const row of actionsRes.data as Array<{ action: string }>) {
        if (row.action) actionsSet.add(row.action);
      }
    }

    const total = listRes.count ?? 0;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const response = jsonOk<AuditLogsListResponse>({
      items: (listRes.data ?? []) as AuditLogRow[],
      page,
      pageSize,
      total,
      totalPages,
      actions: [...actionsSet].sort(),
    });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to load audit logs.");
  }
}
