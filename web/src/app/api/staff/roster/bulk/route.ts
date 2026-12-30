import { z } from "zod";
import { recordAudit } from "@/lib/audit";
import { applyRefreshedSessionCookie, requireStaff } from "@/lib/auth";
import { resolveBulkRoleEntries, type MatchableMember } from "@/lib/bulkRoleMatch";
import { getEnv, SNOWFLAKE_RE } from "@/lib/env";
import {
  assertSameOrigin,
  enforceRateLimit,
  HttpError,
  jsonError,
  jsonOk,
  parseJsonBody,
} from "@/lib/security";
import { getPortalSettings } from "@/lib/settings";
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
  division: z.string().nullable().optional(),
  reason: z.string().nullable().optional(),
});

const bulkRequestSchema = z.object({
  mode: z.enum(["preview", "apply"]),
  sendDms: z.boolean().optional().default(false),
  entries: z
    .array(bulkEntrySchema)
    .min(1, "Provide at least 1 entry.")
    .max(MAX_BULK_ENTRIES, `Max ${MAX_BULK_ENTRIES} entries per batch.`),
});

async function fetchAllMembersPaged(): Promise<GuildMemberCacheRow[]> {
  const supabase = getSupabaseAdmin();
  const allMembers: GuildMemberCacheRow[] = [];
  const PAGE_SIZE = 1000;
  for (let from = 0; ; from += PAGE_SIZE) {
    const pageRes = await supabase
      .from("guild_members_cache")
      .select("user_id,username,global_name,nickname,highest_role_id,highest_role_name,division")
      .order("user_id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (pageRes.error) {
      throw new Error(`BULK_MEMBERS_FETCH_FAILED:${pageRes.error.code ?? "unknown"}`);
    }
    const batch = (pageRes.data ?? []) as GuildMemberCacheRow[];
    allMembers.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }
  return allMembers;
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const body = await parseJsonBody(request, bulkRequestSchema, 128_000);
    const isApply = body.mode === "apply";

    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: isApply });
    enforceRateLimit(`staff-bulk-role:${session.userId}`, isApply ? 5 : 20, 60_000);

    const env = getEnv();
    const settings = await getPortalSettings();
    const configuredDivisions = Array.isArray(settings.divisions_json) ? settings.divisions_json : [];
    const hasDivisionEntry = body.entries.some((e) => typeof e.division === "string" && e.division.trim().length > 0);
    if (env.APPROVED_ROLE_IDS.length === 0 && !hasDivisionEntry) {
      throw new HttpError(403, "APPROVED_ROLES_UNCONFIGURED", "No roles are configured in APPROVED_ROLE_IDS.");
    }

    const allowlistSet = new Set(env.APPROVED_ROLE_IDS);
    const protectedSet = new Set([...env.APPROVED_ROLE_IDS, ...env.DISPLAY_ONLY_ROLE_IDS]);
    const supabase = getSupabaseAdmin();

    // Parallelize roles & approved apps fetches alongside the paged member scan.
    const [allMembers, rolesRes, appsRes] = await Promise.all([
      fetchAllMembersPaged(),
      supabase
        .from("guild_roles_cache")
        .select("role_id,name,color,position,allowlisted")
        .order("position", { ascending: false }),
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

    const latestAppByUser = new Map<string, { id: string; assigned_role_id: string | null }>();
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
        division: m.division ?? null,
        character_name: null,
        application_id: app?.id ?? null,
        assigned_role_id: app?.assigned_role_id ?? null,
      };
    });

    const rows = resolveBulkRoleEntries(
      body.entries,
      matchableMembers,
      allowlistedRoles,
      displayOnlyRoles,
      configuredDivisions,
    );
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

    const roleUpdateRows = readyRows.filter((r) => r.roleChanged && r.targetRoleId);
    const divisionUpdateRows = readyRows.filter((r) => r.divisionChanged && r.matchedUserId);

    const roleJobsToInsert = roleUpdateRows.map((row) => ({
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

    // Group division updates by targetDivision value to avoid N individual round-trips.
    const allDivRoleIds = Array.from(
      new Set(
        configuredDivisions
          .map((d) => d.discordRoleId?.trim() || "")
          .filter((id) => id.length > 0 && SNOWFLAKE_RE.test(id) && !protectedSet.has(id)),
      ),
    );
    const divJobsToInsert: Array<Record<string, unknown>> = [];
    if (divisionUpdateRows.length > 0) {
      const divGroups = new Map<string, { division: string | null; userIds: string[] }>();
      for (const row of divisionUpdateRows) {
        const key = row.targetDivision === null ? "__NULL__" : `VAL:${row.targetDivision}`;
        const existing = divGroups.get(key);
        if (existing) {
          existing.userIds.push(row.matchedUserId!);
        } else {
          divGroups.set(key, { division: row.targetDivision, userIds: [row.matchedUserId!] });
        }
      }

      const divResults = await Promise.all(
        [...divGroups.values()].map((group) =>
          supabase
            .from("guild_members_cache")
            .update({ division: group.division })
            .in("user_id", group.userIds),
        ),
      );
      const firstErr = divResults.find((res) => res.error)?.error;
      if (firstErr) {
        throw new Error(`BULK_DIVISION_UPDATE_FAILED:${firstErr.code ?? "unknown"}`);
      }

      const allMirrorDivRoleIds = Array.from(
        new Set(
          configuredDivisions
            .map((d) => d.mirrorDiscordRoleId?.trim() || "")
            .filter((id) => id.length > 0 && SNOWFLAKE_RE.test(id)),
        ),
      );
      const mirrorRoleByDivName = new Map(
        configuredDivisions.map((d) => [d.name, d.mirrorDiscordRoleId?.trim() || null]),
      );

      for (const row of divisionUpdateRows) {
        const safeNewRoleId =
          row.targetDivisionRoleId &&
          SNOWFLAKE_RE.test(row.targetDivisionRoleId) &&
          !protectedSet.has(row.targetDivisionRoleId)
            ? row.targetDivisionRoleId
            : null;
        const removeRoleIds = allDivRoleIds.filter((id) => id !== safeNewRoleId);
        const rawMirrorNew = row.targetDivision ? (mirrorRoleByDivName.get(row.targetDivision) ?? null) : null;
        const safeMirrorNewRoleId =
          rawMirrorNew && SNOWFLAKE_RE.test(rawMirrorNew) ? rawMirrorNew : null;
        const mirrorRemoveRoleIds = allMirrorDivRoleIds.filter((id) => id !== safeMirrorNewRoleId);

        if (
          safeNewRoleId !== null ||
          removeRoleIds.length > 0 ||
          safeMirrorNewRoleId !== null ||
          mirrorRemoveRoleIds.length > 0
        ) {
          divJobsToInsert.push({
            application_id: null,
            role_request_id: null,
            job_type: "DIVISION_ROLE_SYNC",
            status: "PENDING",
            requested_by: session.userId,
            payload: {
              user_id: row.matchedUserId,
              division_name: row.targetDivision ?? "None",
              new_role_id: safeNewRoleId,
              remove_role_ids: removeRoleIds,
              mirror_new_role_id: safeMirrorNewRoleId,
              mirror_remove_role_ids: mirrorRemoveRoleIds,
              staff_id: session.userId,
              staff_username: session.username,
            },
          });
        }
      }
    }

    const jobsToInsert = [...roleJobsToInsert, ...divJobsToInsert];
    if (jobsToInsert.length > 0) {
      const { error: jobErr } = await supabase.from("bot_jobs").insert(jobsToInsert);
      if (jobErr) {
        throw new Error(`BULK_JOBS_INSERT_FAILED:${jobErr.code ?? "unknown"}`);
      }
    }

    // Group approved application assigned_role_id updates by targetRoleId instead of N individual PATCHes.
    const appUpdateRows = roleUpdateRows.filter((r) => r.applicationId && r.targetRoleId);
    if (appUpdateRows.length > 0) {
      const appGroups = new Map<string, string[]>();
      for (const r of appUpdateRows) {
        const list = appGroups.get(r.targetRoleId!);
        if (list) list.push(r.applicationId!);
        else appGroups.set(r.targetRoleId!, [r.applicationId!]);
      }

      const appSideEffectResults = await Promise.all([
        ...[...appGroups.entries()].map(([roleId, appIds]) =>
          supabase
            .from("applications")
            .update({ assigned_role_id: roleId })
            .in("id", appIds)
            .eq("status", "APPROVED"),
        ),
        supabase.from("staff_actions").insert(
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
        ),
      ]);

      const appUpdateResults = appSideEffectResults.slice(0, appGroups.size);
      const actionsInsertResult = appSideEffectResults[appGroups.size];
      for (const res of appUpdateResults) {
        if (res.error) {
          // eslint-disable-next-line no-console
          console.error(`BULK_APP_ROLE_UPDATE_FAILED:${res.error.code ?? "unknown"}`);
        }
      }
      if (actionsInsertResult?.error) {
        // eslint-disable-next-line no-console
        console.error(`BULK_STAFF_ACTIONS_INSERT_FAILED:${actionsInsertResult.error.code ?? "unknown"}`);
      }
    }

    await recordAudit({
      actorId: session.userId,
      actorUsername: session.username,
      action: "ROSTER_BULK",
      targetLabel: `${readyRows.length} member(s)`,
      details: {
        queued: readyRows.length,
        roleUpdates: roleUpdateRows.length,
        divisionUpdates: divisionUpdateRows.length,
        skipped: skippedRows.length,
        sendDms: body.sendDms,
      },
    });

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
