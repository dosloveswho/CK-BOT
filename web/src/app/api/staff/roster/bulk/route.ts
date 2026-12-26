import { z } from "zod";
import { applyRefreshedSessionCookie, requireStaff } from "@/lib/auth";
import { resolveBulkRoleEntries, type MatchableMember } from "@/lib/bulkRoleMatch";
import { getEnv } from "@/lib/env";
import {
  assertSameOrigin,
  enforceRateLimit,
  HttpError,
  jsonError,
  jsonOk,
  parseJsonBody,
} from "@/lib/security";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { GuildMemberCacheRow, GuildRoleCacheRow } from "@/lib/types";

export const dynamic = "force-dynamic";

const MAX_BULK_ENTRIES = 100;

const bulkEntrySchema = z.object({
  userId: z.string().nullable().optional(),
  name: z.string().nullable().optional(),
  roleId: z.string().nullable().optional(),
  roleName: z.string().nullable().optional(),
  role: z.string().nullable().optional(),
  reason: z.string().nullable().optional(),
});

const bulkRequestSchema = z.object({
  mode: z.enum(["preview", "apply"]),
  sendDms: z.boolean().optional().default(false),
  entries: z.array(bulkEntrySchema).min(1, "Provide at least 1 entry.").max(MAX_BULK_ENTRIES, `Max ${MAX_BULK_ENTRIES} entries per batch.`),
});

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const body = await parseJsonBody(request, bulkRequestSchema, 128_000);
    const isApply = body.mode === "apply";

    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: isApply });
    enforceRateLimit(`staff-bulk-role:${session.userId}`, isApply ? 5 : 20, 60_000);

    const env = getEnv();
    if (env.APPROVED_ROLE_IDS.length === 0) {
      throw new HttpError(403, "APPROVED_ROLES_UNCONFIGURED", "No roles are configured in APPROVED_ROLE_IDS.");
    }

    const allowlistSet = new Set(env.APPROVED_ROLE_IDS);
    const supabase = getSupabaseAdmin();

    const allMembers: GuildMemberCacheRow[] = [];
    const PAGE_SIZE = 1000;
    for (let from = 0; ; from += PAGE_SIZE) {
      const pageRes = await supabase
        .from("guild_members_cache")
        .select("*")
        .order("user_id", { ascending: true })
        .range(from, from + PAGE_SIZE - 1);
      if (pageRes.error) {
        throw new Error(`BULK_MEMBERS_FETCH_FAILED:${pageRes.error.code ?? "unknown"}`);
      }
      const batch = (pageRes.data ?? []) as GuildMemberCacheRow[];
      allMembers.push(...batch);
      if (batch.length < PAGE_SIZE) break;
    }

    const [rolesRes, appsRes] = await Promise.all([
      supabase.from("guild_roles_cache").select("*").order("position", { ascending: false }),
      supabase
        .from("applications")
        .select("id,user_id,assigned_role_id,status")
        .eq("status", "APPROVED")
        .is("deleted_at", null)
        .order("reviewed_at", { ascending: false }),
    ]);

    if (rolesRes.error) {
      throw new Error(`BULK_ROLES_FETCH_FAILED:${rolesRes.error.code ?? "unknown"}`);
    }

    const cachedRoles = (rolesRes.data ?? []) as GuildRoleCacheRow[];
    const allowlistedRoles = cachedRoles.filter((r) => r.allowlisted && allowlistSet.has(r.role_id));
    const displayOnlyRoles = cachedRoles.filter((r) => !r.allowlisted || !allowlistSet.has(r.role_id));

    const latestAppByUser = new Map<
      string,
      { id: string; assigned_role_id: string | null }
    >();
    for (const app of (appsRes.data ?? []) as Array<{
      id: string;
      user_id: string;
      assigned_role_id: string | null;
    }>) {
      if (!latestAppByUser.has(app.user_id)) {
        latestAppByUser.set(app.user_id, app);
      }
    }

    const matchableMembers: MatchableMember[] = allMembers.map((m) => {
      const app = latestAppByUser.get(m.user_id);
      return {
        user_id: m.user_id,
        username: m.username,
        global_name: m.global_name,
        nickname: m.nickname,
        highest_role_id: m.highest_role_id,
        highest_role_name: m.highest_role_name,
        character_name: null,
        application_id: app?.id ?? null,
        assigned_role_id: app?.assigned_role_id ?? null,
      };
    });

    const rows = resolveBulkRoleEntries(body.entries, matchableMembers, allowlistedRoles, displayOnlyRoles);
    const readyRows = rows.filter((r) => r.status === "ready");
    const alreadyRows = rows.filter((r) => r.status === "already_at_role");
    const skippedRows = rows.filter((r) => r.status !== "ready" && r.status !== "already_at_role");

    if (!isApply) {
      const response = jsonOk({
        mode: "preview",
        summary: {
          total: rows.length,
          ready: readyRows.length,
          alreadyAtRole: alreadyRows.length,
          skipped: skippedRows.length,
        },
        rows,
      });
      return applyRefreshedSessionCookie(response, session, refreshed);
    }

    if (readyRows.length === 0) {
      throw new HttpError(400, "NO_READY_ROWS", "No valid entries are ready to update.");
    }

    // Queue all ready DIRECT_ROLE_SYNC jobs in one batch insert.
    const jobsToInsert = readyRows.map((row) => ({
      application_id: row.applicationId,
      role_request_id: null,
      job_type: "DIRECT_ROLE_SYNC",
      status: "PENDING",
      requested_by: session.userId,
      payload: {
        mode: "swap_role",
        kind: "promotion",
        user_id: row.matchedUserId,
        username: row.matchedUsername,
        prev_role_id: row.currentRoleId,
        new_role_id: row.targetRoleId,
        new_role_name: row.targetRoleName,
        staff_id: session.userId,
        staff_username: session.username,
        reason: row.reason ?? "Bulk JSON sync",
        send_dm: body.sendDms,
      },
    }));

    const { error: jobErr } = await supabase.from("bot_jobs").insert(jobsToInsert);
    if (jobErr) {
      throw new Error(`BULK_JOBS_INSERT_FAILED:${jobErr.code ?? "unknown"}`);
    }

    // Update approved application assigned_role_id & record PROMOTED audit entries (best-effort parallel).
    const appUpdateRows = readyRows.filter((r) => r.applicationId && r.targetRoleId);
    if (appUpdateRows.length > 0) {
      await Promise.all(
        appUpdateRows.map((r) =>
          supabase
            .from("applications")
            .update({ assigned_role_id: r.targetRoleId })
            .eq("id", r.applicationId!)
            .eq("status", "APPROVED"),
        ),
      );
      await supabase.from("staff_actions").insert(
        appUpdateRows.map((r) => ({
          application_id: r.applicationId!,
          staff_id: session.userId,
          staff_username: session.username,
          action: "PROMOTED",
          reason: r.reason ?? "Bulk JSON sync",
          metadata: {
            prev_role_id: r.currentRoleId,
            new_role_id: r.targetRoleId,
            role_name: r.targetRoleName,
            source: "bulk_json",
          },
        })),
      );
    }

    const response = jsonOk({
      mode: "apply",
      queuedCount: readyRows.length,
      alreadyAtRoleCount: alreadyRows.length,
      skippedCount: skippedRows.length,
      rows,
    });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to process bulk role update.");
  }
}
