import { Client, Guild, PermissionFlagsBits, Role } from "discord.js";
import { config } from "../config";
import { logInfo, logWarn } from "../utils/logger";

function getDiscordErrorCode(err: unknown): number | undefined {
  if (typeof err !== "object" || err === null) return undefined;
  const candidate = err as { code?: unknown; rawError?: { code?: unknown } };
  if (typeof candidate.code === "number") return candidate.code;
  if (typeof candidate.rawError?.code === "number") return candidate.rawError.code;
  return undefined;
}

export interface MirrorRoleRef {
  roleId: string;
  roleName: string | null;
  mirrorRoleId?: string | null;
}

export interface MirrorRoleChangesInput {
  userId: string;
  add?: MirrorRoleRef[];
  remove?: MirrorRoleRef[];
  reason: string;
}

function getActiveMirrorGuildId(): string | null {
  const id = config.MIRROR_GUILD_ID;
  if (!id || id === config.DISCORD_GUILD_ID) return null;
  return id;
}

function resolveMirrorRole(
  mirrorGuild: Guild,
  ref: MirrorRoleRef,
): Role | null {
  const fromSetting = Boolean(ref.mirrorRoleId);
  const explicitId = ref.mirrorRoleId || config.MIRROR_ROLE_MAP[ref.roleId];
  if (explicitId) {
    const mapped = mirrorGuild.roles.cache.get(explicitId) ?? null;
    if (!mapped) {
      logWarn("Explicit mirror role ID not found in secondary server; trying role name fallback", {
        source: fromSetting ? "secondary_setting" : "MIRROR_ROLE_MAP",
        mirrorGuildName: mirrorGuild.name,
        mirrorRoleId: explicitId,
        primaryRoleId: ref.roleId,
        roleName: ref.roleName,
      });
    } else if (mapped.id === mirrorGuild.id || mapped.managed) {
      logWarn("Explicit mirror role ID is @everyone or bot-managed; trying role name fallback", {
        source: fromSetting ? "secondary_setting" : "MIRROR_ROLE_MAP",
        mirrorGuildName: mirrorGuild.name,
        mirrorRoleId: explicitId,
        roleName: mapped.name,
        managed: mapped.managed,
      });
    } else if (!mapped.editable) {
      logWarn("Mirror role is not editable by bot (move bot role higher in secondary server)", {
        source: fromSetting ? "secondary_setting" : "MIRROR_ROLE_MAP",
        mirrorGuildName: mirrorGuild.name,
        mirrorRoleId: explicitId,
        roleName: mapped.name,
      });
      return null;
    } else {
      return mapped;
    }
  }

  const targetName = ref.roleName?.trim().toLowerCase();
  if (!targetName) {
    return null;
  }

  const matches = Array.from(mirrorGuild.roles.cache.values()).filter(
    (r) => r.id !== mirrorGuild.id && !r.managed && r.name.trim().toLowerCase() === targetName,
  );
  if (matches.length === 0) {
    logWarn("No matching role name found in mirror guild", {
      mirrorGuildName: mirrorGuild.name,
      primaryRoleId: ref.roleId,
      primaryRoleName: ref.roleName,
    });
    return null;
  }
  if (matches.length > 1) {
    logWarn("Multiple roles share the same name in mirror guild; configure Secondary Role ID or MIRROR_ROLE_MAP", {
      mirrorGuildName: mirrorGuild.name,
      primaryRoleId: ref.roleId,
      primaryRoleName: ref.roleName,
      matchCount: matches.length,
    });
    return null;
  }

  const found = matches[0];
  if (!found.editable) {
    logWarn("Matched mirror role is not editable by bot (move bot role higher in secondary server)", {
      mirrorGuildName: mirrorGuild.name,
      primaryRoleId: ref.roleId,
      primaryRoleName: ref.roleName,
      mirrorRoleId: found.id,
    });
    return null;
  }
  return found;
}

/**
 * Mirrors role additions/removals from the primary Discord server to the hidden
 * secondary server (MIRROR_GUILD_ID). Completely best-effort and OpSec-safe:
 * - Never throws or fails the primary job/interaction.
 * - Never writes mirror server IDs or details to Supabase, DMs, or public embeds.
 */
export async function mirrorRoleChanges(
  client: Client,
  input: MirrorRoleChangesInput,
): Promise<void> {
  const mirrorGuildId = getActiveMirrorGuildId();
  if (!mirrorGuildId) return;

  const toAdd = input.add ?? [];
  const toRemove = input.remove ?? [];
  if (toAdd.length === 0 && toRemove.length === 0) return;

  try {
    const mirrorGuild = await client.guilds.fetch(mirrorGuildId);
    const botMember = await mirrorGuild.members.fetchMe();
    if (!botMember.permissions.has(PermissionFlagsBits.ManageRoles)) {
      logWarn("Bot lacks ManageRoles in mirror guild; skipping mirror sync");
      return;
    }

    const mirrorMember = await mirrorGuild.members
      .fetch({ user: input.userId, force: true })
      .catch((err: unknown) => {
        const code = getDiscordErrorCode(err);
        if (code === 10007) {
          logInfo("User is not in mirror guild; skipping mirror sync", { userId: input.userId });
          return null;
        }
        throw err;
      });
    if (!mirrorMember) return;

    await mirrorGuild.roles.fetch();

    const addIds = new Set<string>();
    const resolvedAdd: Role[] = [];
    for (const ref of toAdd) {
      const role = resolveMirrorRole(mirrorGuild, ref);
      if (role && !addIds.has(role.id)) {
        addIds.add(role.id);
        resolvedAdd.push(role);
      }
    }

    const removedNames: string[] = [];
    const seenRemove = new Set<string>();
    for (const ref of toRemove) {
      const role = resolveMirrorRole(mirrorGuild, ref);
      if (!role || addIds.has(role.id) || seenRemove.has(role.id)) continue;
      seenRemove.add(role.id);
      if (!mirrorMember.roles.cache.has(role.id)) continue;
      try {
        await mirrorMember.roles.remove(role.id, input.reason);
        removedNames.push(role.name);
      } catch (err) {
        logWarn("Failed to remove role in mirror guild", {
          userId: input.userId,
          code: getDiscordErrorCode(err),
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    const addedNames: string[] = [];
    for (const role of resolvedAdd) {
      if (mirrorMember.roles.cache.has(role.id)) continue;
      try {
        await mirrorMember.roles.add(role.id, input.reason);
        addedNames.push(role.name);
      } catch (err) {
        logWarn("Failed to add role in mirror guild", {
          userId: input.userId,
          code: getDiscordErrorCode(err),
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    if (addedNames.length > 0 || removedNames.length > 0) {
      logInfo("Mirrored role changes to secondary guild", {
        userId: input.userId,
        added: addedNames.length,
        removed: removedNames.length,
      });
    }
  } catch (err) {
    logWarn("Mirror guild role sync failed (primary action unaffected)", {
      userId: input.userId,
      code: getDiscordErrorCode(err),
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/** Builds MirrorRoleRef entries using role names cached in the primary guild. */
export function buildPrimaryRoleRefs(guild: Guild, roleIds: readonly string[]): MirrorRoleRef[] {
  return roleIds.map((roleId) => ({
    roleId,
    roleName: guild.roles.cache.get(roleId)?.name ?? null,
  }));
}
