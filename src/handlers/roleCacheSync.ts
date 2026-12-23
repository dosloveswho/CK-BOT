import { Guild, Role } from "discord.js";
import { config } from "../config";
import { GuildRolesRepo } from "../db/guildRolesRepo";
import { logError, logInfo, logWarn } from "../utils/logger";

/**
 * Syncs allowlisted approval roles from Discord into Supabase guild_roles_cache
 * so the web portal can display accurate role names, colors, and hierarchy order
 * without holding a Discord bot token.
 */
export async function syncGuildRolesCache(guild: Guild): Promise<void> {
  try {
    if (config.APPROVED_ROLE_IDS.length === 0) {
      await GuildRolesRepo.pruneMissingAllowlisted([]);
      logWarn("APPROVED_ROLE_IDS is empty; cleared allowlisted roles cache");
      return;
    }

    const roles = await guild.roles.fetch();
    const toUpsert: Array<{ role_id: string; name: string; color: number; position: number; allowlisted: boolean }> = [];
    const missing: string[] = [];

    for (const roleId of config.APPROVED_ROLE_IDS) {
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
        allowlisted: true,
      });
    }

    if (toUpsert.length > 0) {
      await GuildRolesRepo.upsertRoles(toUpsert);
    }
    await GuildRolesRepo.pruneMissingAllowlisted(toUpsert.map((row) => row.role_id));

    logInfo("Synced allowlisted guild roles cache", {
      guildId: guild.id,
      syncedCount: toUpsert.length,
      missingCount: missing.length,
    });
    if (missing.length > 0) {
      logWarn("Some APPROVED_ROLE_IDS were not found in guild during cache sync", { missingRoleIds: missing });
    }
  } catch (err) {
    logError("Failed to sync guild roles cache", err, { guildId: guild.id });
  }
}

export async function handleGuildRoleUpdate(role: Role): Promise<void> {
  if (role.guild.id !== config.DISCORD_GUILD_ID) return;
  if (!config.APPROVED_ROLE_IDS.includes(role.id)) return;

  try {
    await GuildRolesRepo.upsertRoles([
      {
        role_id: role.id,
        name: role.name,
        color: role.color,
        position: role.position,
        allowlisted: true,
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
