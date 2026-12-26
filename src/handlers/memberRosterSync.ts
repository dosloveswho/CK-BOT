import { Guild, GuildMember, PartialGuildMember } from "discord.js";
import { config } from "../config";
import { GuildMemberCacheInput, GuildMembersRepo } from "../db/guildMembersRepo";
import { logError, logInfo, logWarn } from "../utils/logger";

const ROSTER_RESYNC_INTERVAL_MS = 10 * 60 * 1000;
let resyncTimer: NodeJS.Timeout | null = null;

function getTrackedRoleIds(): string[] {
  return [...new Set([...config.APPROVED_ROLE_IDS, ...config.DISPLAY_ONLY_ROLE_IDS])];
}

function pickHighestTrackedRole(member: GuildMember): { id: string; name: string } | null {
  const trackedIds = getTrackedRoleIds();
  if (trackedIds.length === 0) return null;
  let best: { id: string; name: string; position: number } | null = null;
  for (const roleId of trackedIds) {
    if (!member.roles.cache.has(roleId)) continue;
    const role = member.guild.roles.cache.get(roleId);
    const position = role?.position ?? 0;
    const name = role?.name ?? `Role ${roleId}`;
    if (!best || position > best.position) {
      best = { id: roleId, name, position };
    }
  }
  return best ? { id: best.id, name: best.name } : null;
}

function toCacheInput(member: GuildMember): GuildMemberCacheInput {
  const trackedSet = new Set(getTrackedRoleIds());
  const heldTracked = [...member.roles.cache.keys()].filter((id) => trackedSet.has(id));
  const highest = pickHighestTrackedRole(member);
  return {
    user_id: member.id,
    username: member.user.username,
    global_name: member.user.globalName ?? null,
    nickname: member.nickname ?? null,
    avatar: member.user.avatar ?? null,
    highest_role_id: highest?.id ?? null,
    highest_role_name: highest?.name ?? null,
    role_ids: heldTracked,
    joined_at: member.joinedAt ? member.joinedAt.toISOString() : null,
  };
}

/**
 * Syncs ALL non-bot Discord guild members into Supabase guild_members_cache so the
 * web portal's Bulk Role Update matcher finds members by their live Discord
 * nickname, display name, or username (even before they hold a faction role).
 * Roster display pages filter on highest_role_id IS NOT NULL.
 */
export async function syncGuildMembersCache(guild: Guild): Promise<void> {
  try {
    await guild.roles.fetch();
    const members = await guild.members.fetch();
    const toUpsert: GuildMemberCacheInput[] = [];

    for (const member of members.values()) {
      if (member.user.bot) continue;
      toUpsert.push(toCacheInput(member));
    }

    if (toUpsert.length > 0) {
      await GuildMembersRepo.upsertMembers(toUpsert);
    }
    await GuildMembersRepo.pruneMissingMembers(toUpsert.map((m) => m.user_id));

    logInfo("Synced all Discord guild members cache", {
      guildId: guild.id,
      memberCount: toUpsert.length,
      factionMemberCount: toUpsert.filter((m) => m.highest_role_id !== null).length,
    });
  } catch (err) {
    logError("Failed to sync guild members roster cache", err, { guildId: guild.id });
  }
}

export async function handleMemberCacheUpdate(member: GuildMember): Promise<void> {
  if (member.guild.id !== config.DISCORD_GUILD_ID || member.user.bot) return;
  try {
    await GuildMembersRepo.upsertMembers([toCacheInput(member)]);
  } catch (err) {
    logWarn("Failed to update member in roster cache", {
      userId: member.id,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export async function handleMemberCacheRemove(member: GuildMember | PartialGuildMember): Promise<void> {
  if (member.guild.id !== config.DISCORD_GUILD_ID) return;
  try {
    await GuildMembersRepo.deleteMember(member.id);
  } catch (err) {
    logWarn("Failed to remove member from roster cache", {
      userId: member.id,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export function startRosterSyncSchedule(guild: Guild): void {
  if (resyncTimer !== null) return;
  resyncTimer = setInterval(() => {
    void syncGuildMembersCache(guild);
  }, ROSTER_RESYNC_INTERVAL_MS);
  resyncTimer.unref?.();
}

export function stopRosterSyncSchedule(): void {
  if (resyncTimer !== null) {
    clearInterval(resyncTimer);
    resyncTimer = null;
  }
}
