import { isMissingTableError } from "@/lib/audit";
import { applyRefreshedSessionCookie, requireStaff } from "@/lib/auth";
import { buildDiscordAvatarUrl } from "@/lib/discord";
import { jsonError, jsonOk } from "@/lib/security";
import { getPortalSettings } from "@/lib/settings";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { GuildMemberCacheRow, RulesComplianceResponse } from "@/lib/types";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 1000;
const MAX_PAGES = 10;

async function fetchActiveMembersPaged(supabase: ReturnType<typeof getSupabaseAdmin>): Promise<GuildMemberCacheRow[]> {
  const members: GuildMemberCacheRow[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const from = page * PAGE_SIZE;
    const res = await supabase
      .from("guild_members_cache")
      .select("user_id,username,global_name,nickname,avatar,highest_role_name,highest_role_id")
      .not("highest_role_id", "is", null)
      .order("user_id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);

    if (res.error) {
      throw new Error(`COMPLIANCE_MEMBERS_FAILED:${res.error.code ?? "unknown"}`);
    }
    const batch = (res.data ?? []) as GuildMemberCacheRow[];
    members.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }
  return members;
}

export async function GET(request: Request) {
  try {
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: false });
    const settings = await getPortalSettings();
    const rulesVersion = settings.rules_version;
    const supabase = getSupabaseAdmin();

    const [members, acksRes, remindersRes] = await Promise.all([
      fetchActiveMembersPaged(supabase),
      supabase
        .from("rules_acknowledgments")
        .select("user_id")
        .eq("rules_version", rulesVersion),
      supabase
        .from("rules_reminders")
        .select("user_id,last_reminded_at")
        .eq("rules_version", rulesVersion),
    ]);

    const ackedSet = new Set<string>();
    if (!acksRes.error && Array.isArray(acksRes.data)) {
      for (const row of acksRes.data as Array<{ user_id: string }>) {
        ackedSet.add(row.user_id);
      }
    }

    const remindedMap = new Map<string, string>();
    if (!remindersRes.error && Array.isArray(remindersRes.data)) {
      for (const row of remindersRes.data as Array<{ user_id: string; last_reminded_at: string }>) {
        remindedMap.set(row.user_id, row.last_reminded_at);
      }
    } else if (remindersRes.error && !isMissingTableError(remindersRes.error)) {
      throw new Error(`COMPLIANCE_REMINDERS_FAILED:${remindersRes.error.code ?? "unknown"}`);
    }

    const pending = members
      .filter((m) => !ackedSet.has(m.user_id))
      .map((m) => ({
        user_id: m.user_id,
        username: m.username,
        displayName: m.nickname || m.global_name || m.username,
        avatarUrl: buildDiscordAvatarUrl(m.user_id, m.avatar, 64),
        highest_role_name: m.highest_role_name ?? null,
        last_reminded_at: remindedMap.get(m.user_id) ?? null,
      }))
      .sort((a, b) => a.displayName.localeCompare(b.displayName));

    const totalMembers = members.length;
    const acknowledgedCount = Math.max(0, totalMembers - pending.length);

    const response = jsonOk<RulesComplianceResponse>({
      rulesVersion,
      totalMembers,
      acknowledgedCount,
      pending,
    });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to load rules compliance.");
  }
}
