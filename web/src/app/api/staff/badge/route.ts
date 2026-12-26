import { applyRefreshedSessionCookie, requireStaff } from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/security";
import { getSupabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";

interface DashboardStatsRpc {
  pending_applications?: number;
  pending_role_requests?: number;
}

export async function GET(request: Request) {
  try {
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: false });
    const supabase = getSupabaseAdmin();

    const rpcRes = await supabase.rpc("get_staff_dashboard_stats");
    if (!rpcRes.error && rpcRes.data && typeof rpcRes.data === "object") {
      const stats = rpcRes.data as DashboardStatsRpc;
      const pendingApplications = Number(stats.pending_applications ?? 0);
      const pendingRoleRequests = Number(stats.pending_role_requests ?? 0);
      const response = jsonOk({
        pendingApplications,
        pendingRoleRequests,
        total: pendingApplications + pendingRoleRequests,
      });
      return applyRefreshedSessionCookie(response, session, refreshed);
    }

    // Fallback before Migration 006 installs get_staff_dashboard_stats().
    const [appsRes, roleReqsRes] = await Promise.all([
      supabase
        .from("applications")
        .select("id", { count: "exact", head: true })
        .eq("status", "PENDING")
        .is("deleted_at", null),
      supabase
        .from("role_requests")
        .select("id", { count: "exact", head: true })
        .eq("status", "PENDING"),
    ]);

    const pendingApplications = appsRes.count ?? 0;
    const pendingRoleRequests = roleReqsRes.error ? 0 : (roleReqsRes.count ?? 0);

    const response = jsonOk({
      pendingApplications,
      pendingRoleRequests,
      total: pendingApplications + pendingRoleRequests,
    });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to load pending badge count.");
  }
}
