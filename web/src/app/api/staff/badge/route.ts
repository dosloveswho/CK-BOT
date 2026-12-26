import { applyRefreshedSessionCookie, requireStaff } from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/security";
import { getSupabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: false });
    const supabase = getSupabaseAdmin();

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
