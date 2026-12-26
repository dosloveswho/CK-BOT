import { Guild, Role } from "discord.js";
import { config } from "../config";
import { GuildRolesRepo } from "../db/guildRolesRepo";
import { logError, logInfo, logWarn } from "../utils/logger";

/**
 * Syncs allowlisted approval roles (allowlisted=true) and optional display-only roles
 * (allowlisted=false) from Discord into Supabase guild_roles_cache so the web portal
 * can display accurate role names, colors, and hierarchy order without a bot token.
 */
export async function syncGuildRolesCache(guild: Guild): Promise<void> {
  try {
    const approvedSet = new Set(config.APPROVED_ROLE_IDS);
    const displayOnlyIds = config.DISPLAY_ONLY_ROLE_IDS.filter((id) => !approvedSet.has(id));
    const trackedIds = [...approvedSet, ...displayOnlyIds];

    if (trackedIds.length === 0) {
      await GuildRolesRepo.pruneMissingAllowlisted([]);
      logWarn("APPROVED_ROLE_IDS and DISPLAY_ONLY_ROLE_IDS are empty; cleared roles cache");
      return;
    }

    const roles = await guild.roles.fetch();
    const toUpsert: Array<{ role_id: string; name: string; color: number; position: number; allowlisted: boolean }> = [];
    const missing: string[] = [];

    for (const roleId of trackedIds) {
      const role = roles.get(roleId);
      if (!role) {
        missing.push(roleId);
        continue;
      }
      toUpsert.push({
        role_id: role.id,
        name: role.name,
        color: role.color,
        position: role.position,
        allowlisted: approvedSet.has(roleId),
      });
    }

    if (toUpsert.length > 0) {
      await GuildRolesRepo.upsertRoles(toUpsert);
    }
    await GuildRolesRepo.pruneMissingAllowlisted(toUpsert.map((row) => row.role_id));

    logInfo("Synced guild roles cache", {
      guildId: guild.id,
      allowlistedCount: toUpsert.filter((r) => r.allowlisted).length,
      displayOnlyCount: toUpsert.filter((r) => !r.allowlisted).length,
      missingCount: missing.length,
    });
    if (missing.length > 0) {
      logWarn("Some configured role IDs were not found in guild during cache sync", { missingRoleIds: missing });
    }
  } catch (err) {
    logError("Failed to sync guild roles cache", err, { guildId: guild.id });
  }
}

export async function handleGuildRoleUpdate(role: Role): Promise<void> {
  if (role.guild.id !== config.DISCORD_GUILD_ID) return;
  const isApproved = config.APPROVED_ROLE_IDS.includes(role.id);
  const isDisplayOnly = config.DISPLAY_ONLY_ROLE_IDS.includes(role.id);
  if (!isApproved && !isDisplayOnly) return;

  try {
    await GuildRolesRepo.upsertRoles([
      {
        role_id: role.id,
        name: role.name,
        color: role.color,
        position: role.position,
        allowlisted: isApproved,
      },
    ]);
  } catch (err) {
    logError("Failed to update guild role in cache", err, { roleId: role.id, guildId: role.guild.id });
  }
}

export async function handleGuildRoleDelete(role: Role): Promise<void> {
  if (role.guild.id !== config.DISCORD_GUILD_ID) return;

  try {
    await GuildRolesRepo.deleteRole(role.id);
  } catch (err) {
    logError("Failed to delete guild role from cache", err, { roleId: role.id, guildId: role.guild.id });
  }
}
