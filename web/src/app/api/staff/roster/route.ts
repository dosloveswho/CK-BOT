import { isMissingTableError } from "@/lib/audit";
import { applyRefreshedSessionCookie, requireStaff } from "@/lib/auth";
import { buildDiscordAvatarUrl } from "@/lib/discord";
import { getEnv } from "@/lib/env";
import { jsonError, jsonOk } from "@/lib/security";
import { getPortalSettings } from "@/lib/settings";
import { getSupabaseAdmin } from "@/lib/supabase";
import type {
  BotJobRow,
  GuildMemberCacheRow,
  GuildRoleCacheRow,
  MemberRecordType,
  RosterMemberItem,
} from "@/lib/types";

export const dynamic = "force-dynamic";

const MEMBER_CHUNK_SIZE = 300;
const ROSTER_JOB_COLUMNS =
  "id,application_id,role_request_id,job_type,status,last_error,payload,created_at,completed_at";

interface MemberRecordCountRpcRow {
  user_id: string;
  strike_count: number;
  warning_count: number;
  commendation_count: number;
}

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
    const env = getEnv();
    const allowlistSet = new Set(env.APPROVED_ROLE_IDS);
    const supabase = getSupabaseAdmin();

    const todayIsoDate = new Date().toISOString().slice(0, 10);
    const [membersRes, rolesRes, jobsRes, settings, recordCountsRpcRes, syncJobRes, loaRes] = await Promise.all([
      supabase
        .from("guild_members_cache")
        .select("*")
        .not("highest_role_id", "is", null)
        .order("joined_at", { ascending: true }),
      supabase
        .from("guild_roles_cache")
        .select("*")
        .order("position", { ascending: false })
        .order("name", { ascending: true }),
      supabase
        .from("bot_jobs")
        .select(ROSTER_JOB_COLUMNS)
        .in("job_type", ["DIRECT_ROLE_SYNC", "DIRECT_CK_SYNC", "ROLE_CHANGE_SYNC", "DIVISION_ROLE_SYNC"])
        .order("created_at", { ascending: false })
        .limit(250),
      getPortalSettings(),
      supabase.rpc("get_member_record_counts"),
      supabase
        .from("bot_jobs")
        .select("id,job_type,status,last_error,created_at,completed_at")
        .eq("job_type", "FORCE_ROSTER_SYNC")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase
        .from("loa_requests")
        .select("user_id,start_date,end_date")
        .eq("status", "APPROVED")
        .gte("end_date", todayIsoDate),
    ]);

    if (membersRes.error) {
      throw new Error(`ROSTER_MEMBERS_FAILED:${membersRes.error.code ?? "unknown"}`);
    }
    if (rolesRes.error) {
      throw new Error(`ROSTER_ROLES_FAILED:${rolesRes.error.code ?? "unknown"}`);
    }

    const rawMembers = (membersRes.data ?? []) as GuildMemberCacheRow[];
    const memberIds = rawMembers.map((m) => m.user_id);

    // Fetch only approved applications belonging to current roster members (chunked for URL limits).
    const latestAppByUser = new Map<string, { id: string; character_name: string | null }>();
    if (memberIds.length > 0) {
      const appChunks = await Promise.all(
        chunkArray(memberIds, MEMBER_CHUNK_SIZE).map((chunk) =>
          supabase
            .from("applications")
            .select("id,user_id,character_name,reviewed_at")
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
          character_name: string | null;
        }>) {
          if (!latestAppByUser.has(app.user_id)) {
            latestAppByUser.set(app.user_id, { id: app.id, character_name: app.character_name });
          }
        }
      }
    }

    const recordCountsByUser = new Map<string, { strike: number; warning: number; commendation: number }>();
    if (!recordCountsRpcRes.error && Array.isArray(recordCountsRpcRes.data)) {
      for (const row of recordCountsRpcRes.data as MemberRecordCountRpcRow[]) {
        recordCountsByUser.set(row.user_id, {
          strike: Number(row.strike_count ?? 0),
          warning: Number(row.warning_count ?? 0),
          commendation: Number(row.commendation_count ?? 0),
        });
      }
    } else {
      // Fallback before Migration 006 installs get_member_record_counts().
      const recordsRes = await supabase
        .from("member_records")
        .select("user_id,record_type,expires_at");
      if (!recordsRes.error && Array.isArray(recordsRes.data)) {
        const nowMs = Date.now();
        for (const rec of recordsRes.data as Array<{
          user_id: string;
          record_type: MemberRecordType;
          expires_at: string | null;
        }>) {
          if (rec.expires_at) {
            const expMs = Date.parse(rec.expires_at);
            if (!Number.isNaN(expMs) && expMs <= nowMs) continue;
          }
          const entry = recordCountsByUser.get(rec.user_id) ?? { strike: 0, warning: 0, commendation: 0 };
          if (rec.record_type === "STRIKE") entry.strike += 1;
          else if (rec.record_type === "WARNING") entry.warning += 1;
          else if (rec.record_type === "COMMENDATION") entry.commendation += 1;
          recordCountsByUser.set(rec.user_id, entry);
        }
      }
    }

    const cachedRoles = (rolesRes.data ?? []) as GuildRoleCacheRow[];
    const allowlistedRoles =
      allowlistSet.size === 0
        ? []
        : cachedRoles.filter((r) => r.allowlisted && allowlistSet.has(r.role_id));
    const displayRoles = cachedRoles.filter((r) => (r.allowlisted ? allowlistSet.has(r.role_id) : true));
    const rolePosMap = new Map(displayRoles.map((r) => [r.role_id, r.position]));

    const latestJobByUser = new Map<string, BotJobRow>();
    for (const job of (jobsRes.data ?? []) as unknown as BotJobRow[]) {
      const uid = typeof job.payload?.user_id === "string" ? job.payload.user_id : null;
      if (uid && !latestJobByUser.has(uid)) {
        latestJobByUser.set(uid, job);
      }
    }

    const loaByUser = new Map<string, { start_date: string; end_date: string }>();
    if (!loaRes.error && Array.isArray(loaRes.data)) {
      for (const row of loaRes.data as Array<{ user_id: string; start_date: string; end_date: string }>) {
        if (!loaByUser.has(row.user_id)) {
          loaByUser.set(row.user_id, { start_date: row.start_date, end_date: row.end_date });
        }
      }
    } else if (loaRes.error && !isMissingTableError(loaRes.error)) {
      // eslint-disable-next-line no-console
      console.error(`ROSTER_LOA_FETCH_FAILED:${loaRes.error.code ?? "unknown"}`);
    }

    const members: RosterMemberItem[] = rawMembers
      .map((m) => {
        const app = latestAppByUser.get(m.user_id);
        const counts = recordCountsByUser.get(m.user_id);
        return {
          ...m,
          division: m.division ?? null,
          role_ids: Array.isArray(m.role_ids) ? m.role_ids : [],
          avatarUrl: buildDiscordAvatarUrl(m.user_id, m.avatar, 64),
          applicationId: app?.id ?? null,
          characterName: m.nickname || m.global_name || app?.character_name || null,
          latestJob: latestJobByUser.get(m.user_id) ?? null,
          strikeCount: counts?.strike ?? 0,
          warningCount: counts?.warning ?? 0,
          commendationCount: counts?.commendation ?? 0,
          loa: loaByUser.get(m.user_id) ?? null,
        };
      })
      .sort((a, b) => {
        const pa = a.highest_role_id ? (rolePosMap.get(a.highest_role_id) ?? 0) : -1;
        const pb = b.highest_role_id ? (rolePosMap.get(b.highest_role_id) ?? 0) : -1;
        if (pb !== pa) return pb - pa;
        return (a.characterName || a.global_name || a.username).localeCompare(
          b.characterName || b.global_name || b.username,
        );
      });

    const divisions = Array.isArray(settings.divisions_json) ? settings.divisions_json : [];
    const latestSyncJob = syncJobRes.error ? null : (syncJobRes.data ?? null);
    const response = jsonOk({ members, allowlistedRoles, displayRoles, divisions, latestSyncJob });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to load faction roster.");
  }
}
