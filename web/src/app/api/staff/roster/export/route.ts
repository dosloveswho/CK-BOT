import { NextResponse } from "next/server";
import { recordAudit } from "@/lib/audit";
import { applyRefreshedSessionCookie, requireStaff } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { roleColorToHex } from "@/lib/formatting";
import { enforceRateLimit, jsonError } from "@/lib/security";
import { getPortalSettings } from "@/lib/settings";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { GuildMemberCacheRow, GuildRoleCacheRow } from "@/lib/types";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 1000;
const MAX_PAGES = 10;
const APP_CHUNK_SIZE = 300;

function chunkArray<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export async function GET(request: Request) {
  try {
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: false });
    enforceRateLimit(`roster-export-json:${session.userId}`, 10, 60_000);

    const url = new URL(request.url);
    const includeUnassigned = url.searchParams.get("includeUnassigned") === "true";

    const env = getEnv();
    const allowlistSet = new Set(env.APPROVED_ROLE_IDS);
    const supabase = getSupabaseAdmin();

    const fetchAllMembers = async (): Promise<{ rows: GuildMemberCacheRow[]; truncated: boolean }> => {
      const rows: GuildMemberCacheRow[] = [];
      let truncated = false;

      for (let page = 0; page < MAX_PAGES; page += 1) {
        const from = page * PAGE_SIZE;
        let query = supabase
          .from("guild_members_cache")
          .select(
            "user_id,username,global_name,nickname,highest_role_id,highest_role_name,role_ids,division,joined_at,updated_at",
          )
          .order("user_id", { ascending: true })
          .range(from, from + PAGE_SIZE - 1);

        if (!includeUnassigned) {
          query = query.not("highest_role_id", "is", null);
        }

        const res = await query;
        if (res.error) {
          throw new Error(`ROSTER_EXPORT_MEMBERS_FAILED:${res.error.code ?? "unknown"}`);
        }
        const batch = (res.data ?? []) as GuildMemberCacheRow[];
        rows.push(...batch);
        if (batch.length < PAGE_SIZE) break;
        if (page === MAX_PAGES - 1) truncated = true;
      }

      return { rows, truncated };
    };

    const [membersResult, rolesRes, settings] = await Promise.all([
      fetchAllMembers(),
      supabase
        .from("guild_roles_cache")
        .select("role_id,name,color,position,allowlisted,updated_at")
        .order("position", { ascending: false })
        .order("name", { ascending: true }),
      getPortalSettings(),
    ]);

    if (rolesRes.error) {
      throw new Error(`ROSTER_EXPORT_ROLES_FAILED:${rolesRes.error.code ?? "unknown"}`);
    }

    const cachedRoles = (rolesRes.data ?? []) as GuildRoleCacheRow[];
    const roleMap = new Map(cachedRoles.map((r) => [r.role_id, r]));

    // Cross-reference each member's latest saved APPROVED application role in the DB.
    const latestAppByUser = new Map<string, { id: string; assigned_role_id: string | null }>();
    const memberIds = membersResult.rows.map((m) => m.user_id);
    if (memberIds.length > 0) {
      const appChunks = await Promise.all(
        chunkArray(memberIds, APP_CHUNK_SIZE).map((chunk) =>
          supabase
            .from("applications")
            .select("id,user_id,assigned_role_id,reviewed_at")
            .in("user_id", chunk)
            .eq("status", "APPROVED")
            .is("deleted_at", null)
            .order("reviewed_at", { ascending: false }),
        ),
      );
      for (const appChunk of appChunks) {
        if (appChunk.error) continue;
        for (const app of (appChunk.data ?? []) as Array<{
          id: string;
          user_id: string;
          assigned_role_id: string | null;
        }>) {
          if (!latestAppByUser.has(app.user_id)) {
            latestAppByUser.set(app.user_id, {
              id: app.id,
              assigned_role_id: app.assigned_role_id ?? null,
            });
          }
        }
      }
    }

    const roles = cachedRoles.map((r) => {
      const isAllowlisted = r.allowlisted && allowlistSet.has(r.role_id);
      return {
        roleId: r.role_id,
        name: r.name,
        color: r.color,
        colorHex: roleColorToHex(r.color),
        position: r.position,
        allowlisted: isAllowlisted,
        kind: isAllowlisted ? ("allowlisted" as const) : ("display_only" as const),
        updatedAt: r.updated_at,
      };
    });

    const divisions = (Array.isArray(settings.divisions_json) ? settings.divisions_json : []).map((d) => ({
      id: d.id,
      name: d.name,
      color: d.color,
      discordRoleId: d.discordRoleId ?? null,
    }));

    const members = membersResult.rows
      .map((m) => {
        const displayName = m.nickname || m.global_name || m.username;
        const roleIds = Array.isArray(m.role_ids) ? m.role_ids : [];
        const highestRole = m.highest_role_id ? roleMap.get(m.highest_role_id) : undefined;
        const isAllowlistedRole = Boolean(
          m.highest_role_id && highestRole?.allowlisted && allowlistSet.has(m.highest_role_id),
        );
        const roleKind = m.highest_role_id
          ? isAllowlistedRole
            ? ("allowlisted" as const)
            : ("display_only" as const)
          : null;
        const app = latestAppByUser.get(m.user_id);

        return {
          userId: m.user_id,
          name: displayName,
          username: m.username,
          globalName: m.global_name,
          nickname: m.nickname,
          roleId: m.highest_role_id,
          role: m.highest_role_name,
          roleKind,
          allRoleIds: roleIds,
          allRoleNames: roleIds.map((id) => roleMap.get(id)?.name ?? id),
          division: m.division ?? null,
          savedApplicationId: app?.id ?? null,
          savedAssignedRoleId: app?.assigned_role_id ?? null,
          joinedAt: m.joined_at,
          updatedAt: m.updated_at,
        };
      })
      .sort((a, b) => {
        const pa = a.roleId ? (roleMap.get(a.roleId)?.position ?? 0) : -1;
        const pb = b.roleId ? (roleMap.get(b.roleId)?.position ?? 0) : -1;
        if (pb !== pa) return pb - pa;
        return a.name.localeCompare(b.name);
      });

    // Zero-ambiguity entries ready to paste directly into Bulk Role Update (JSON).
    // Excludes display-only roles so leadership roles are never rejected on re-import.
    const bulkSyncEntries = members
      .filter((m) => m.roleKind === "allowlisted" && m.roleId && m.role)
      .map((m) => ({
        userId: m.userId,
        name: m.name,
        roleId: m.roleId!,
        role: m.role!,
        ...(m.division ? { division: m.division } : {}),
        reason: "Sync",
      }));

    const allowlistedRolesCount = roles.filter((r) => r.allowlisted).length;
    const payload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      exportedBy: {
        userId: session.userId,
        username: session.username,
      },
      includeUnassigned,
      counts: {
        roles: roles.length,
        allowlistedRoles: allowlistedRolesCount,
        displayOnlyRoles: roles.length - allowlistedRolesCount,
        divisions: divisions.length,
        members: members.length,
        bulkSyncEntries: bulkSyncEntries.length,
      },
      roles,
      divisions,
      members,
      bulkSyncEntries,
    };

    void recordAudit({
      actorId: session.userId,
      actorUsername: session.username,
      action: "ROSTER_EXPORT_JSON",
      details: {
        roles: roles.length,
        divisions: divisions.length,
        members: members.length,
        includeUnassigned,
        truncated: membersResult.truncated,
      },
    });

    const dateStamp = new Date().toISOString().slice(0, 10);
    const response = new NextResponse(JSON.stringify(payload, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="saved-roles-backup-${dateStamp}.json"`,
        "Cache-Control": "no-store",
        ...(membersResult.truncated ? { "X-Truncated": "true" } : {}),
      },
    });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to export saved roles JSON.");
  }
}
