import { applyRefreshedSessionCookie, requireStaff } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { jsonError, jsonOk } from "@/lib/security";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { GuildRoleCacheRow, StaffMetricsResponse } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: false });
    const env = getEnv();
    const allowlistSet = new Set(env.APPROVED_ROLE_IDS);
    const supabase = getSupabaseAdmin();

    const [
      pendingAppsRes,
      pendingReqsRes,
      approvedRes,
      rejectedRes,
      ckRes,
      promotionsRes,
      reviewTimesRes,
      actionsRes,
      rolesRes,
      membersRes,
    ] = await Promise.all([
      supabase.from("applications").select("id", { count: "exact", head: true }).eq("status", "PENDING").is("deleted_at", null),
      supabase.from("role_requests").select("id", { count: "exact", head: true }).eq("status", "PENDING"),
      supabase.from("applications").select("id", { count: "exact", head: true }).eq("status", "APPROVED").is("deleted_at", null),
      supabase.from("applications").select("id", { count: "exact", head: true }).eq("status", "REJECTED").is("deleted_at", null),
      supabase.from("applications").select("id", { count: "exact", head: true }).eq("status", "CK").is("deleted_at", null),
      supabase.from("staff_actions").select("id", { count: "exact", head: true }).in("action", ["PROMOTED", "ROLE_REQUEST_APPROVED"]),
      supabase
        .from("applications")
        .select("submitted_at,created_at,reviewed_at")
        .in("status", ["APPROVED", "REJECTED"])
        .not("reviewed_at", "is", null)
        .order("reviewed_at", { ascending: false })
        .limit(200),
      supabase
        .from("staff_actions")
        .select("staff_id,staff_username,action")
        .in("action", ["APPROVED", "REJECTED", "CK", "PROMOTED", "ROLE_REQUEST_APPROVED", "ROLE_REQUEST_REJECTED"])
        .order("created_at", { ascending: false })
        .limit(500),
      supabase.from("guild_roles_cache").select("*").order("position", { ascending: false }),
      supabase.from("guild_members_cache").select("highest_role_id"),
    ]);

    // Compute average review hours from recent reviewed applications.
    let avgReviewHours: number | null = null;
    if (reviewTimesRes.data && reviewTimesRes.data.length > 0) {
      let totalMs = 0;
      let counted = 0;
      for (const row of reviewTimesRes.data as Array<{ submitted_at: string | null; created_at: string; reviewed_at: string | null }>) {
        const start = Date.parse(row.submitted_at || row.created_at);
        const end = row.reviewed_at ? Date.parse(row.reviewed_at) : NaN;
        if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
          totalMs += end - start;
          counted += 1;
        }
      }
      if (counted > 0) {
        avgReviewHours = Math.round((totalMs / counted / 3_600_000) * 10) / 10;
      }
    }

    // Count members per allowlisted role.
    const countByRoleId = new Map<string, number>();
    for (const m of (membersRes.data ?? []) as Array<{ highest_role_id: string | null }>) {
      if (m.highest_role_id) {
        countByRoleId.set(m.highest_role_id, (countByRoleId.get(m.highest_role_id) ?? 0) + 1);
      }
    }

    const membersByRole = ((rolesRes.data ?? []) as GuildRoleCacheRow[])
      .filter((r) => (!r.allowlisted ? true : allowlistSet.size === 0 ? true : allowlistSet.has(r.role_id)))
      .map((r) => ({
        roleId: r.role_id,
        name: r.name,
        color: r.color,
        count: countByRoleId.get(r.role_id) ?? 0,
      }));

    // Top reviewing staff.
    const reviewerCounts = new Map<string, { staffId: string; username: string; count: number }>();
    for (const a of (actionsRes.data ?? []) as Array<{ staff_id: string; staff_username: string | null }>) {
      if (!a.staff_id || a.staff_id.startsWith("system")) continue;
      const existing = reviewerCounts.get(a.staff_id);
      if (existing) {
        existing.count += 1;
      } else {
        reviewerCounts.set(a.staff_id, {
          staffId: a.staff_id,
          username: a.staff_username || a.staff_id,
          count: 1,
        });
      }
    }
    const topReviewers = [...reviewerCounts.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);

    const payload: StaffMetricsResponse = {
      pendingApplications: pendingAppsRes.count ?? 0,
      pendingRoleRequests: pendingReqsRes.error ? 0 : (pendingReqsRes.count ?? 0),
      approvedCount: approvedRes.count ?? 0,
      rejectedCount: rejectedRes.count ?? 0,
      ckCount: ckRes.count ?? 0,
      promotionsCount: promotionsRes.error ? 0 : (promotionsRes.count ?? 0),
      avgReviewHours,
      membersByRole,
      topReviewers,
    };

    const response = jsonOk(payload);
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to load staff metrics.");
  }
}
