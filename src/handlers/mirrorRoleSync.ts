import { Client, Guild, PermissionFlagsBits, Role } from "discord.js";
import { config } from "../config";
import { GuildMembersRepo } from "../db/guildMembersRepo";
import { PortalExtrasRepo } from "../db/portalExtrasRepo";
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

export interface MirrorPullSummary {
  matchedMembers: number;
  rolesUpdated: number;
  divisionsUpdated: number;
  nicknamesUpdated: number;
  errors: number;
}

const DISCORD_NICKNAME_MAX = 32;

/**
 * Pulls rank roles (APPROVED_ROLE_IDS), division roles/assignments, and non-empty
 * server nicknames from MIRROR_GUILD_ID onto DISCORD_GUILD_ID for members present
 * in both servers. Never touches DISPLAY_ONLY_ROLE_IDS and never strips roles from
 * members who aren't in the secondary server.
 */
export async function pullSyncFromMirrorToPrimary(
  client: Client,
  options?: { syncNicknames?: boolean },
): Promise<MirrorPullSummary> {
  const summary: MirrorPullSummary = {
    matchedMembers: 0,
    rolesUpdated: 0,
    divisionsUpdated: 0,
    nicknamesUpdated: 0,
    errors: 0,
  };

  const mirrorGuildId = getActiveMirrorGuildId();
  if (!mirrorGuildId) {
    logWarn("Mirror pull sync requested, but MIRROR_GUILD_ID is unset or matches DISCORD_GUILD_ID");
    return summary;
  }

  const syncNicknames = options?.syncNicknames !== false;
  const primaryGuild = await client.guilds.fetch(config.DISCORD_GUILD_ID);
  const mirrorGuild = await client.guilds.fetch(mirrorGuildId);

  const [primaryBot, , , primaryMembers, mirrorMembers, divisions] = await Promise.all([
    primaryGuild.members.fetchMe(),
    primaryGuild.roles.fetch(),
    mirrorGuild.roles.fetch(),
    primaryGuild.members.fetch(),
    mirrorGuild.members.fetch(),
    PortalExtrasRepo.getDivisions().catch(() => []),
  ]);

  const canManageRoles = primaryBot.permissions.has(PermissionFlagsBits.ManageRoles);
  const canManageNicks = primaryBot.permissions.has(PermissionFlagsBits.ManageNicknames);
  const protectedSet = new Set([...config.APPROVED_ROLE_IDS, ...config.DISPLAY_ONLY_ROLE_IDS]);

  // 1. Build reverse map: mirrorRoleId -> { primaryRole, position } for APPROVED_ROLE_IDS only.
  const rankByMirrorRoleId = new Map<string, { primaryRole: Role; position: number }>();
  for (const primaryRoleId of config.APPROVED_ROLE_IDS) {
    const primaryRole = primaryGuild.roles.cache.get(primaryRoleId);
    if (!primaryRole || primaryRole.id === primaryGuild.id || primaryRole.managed) continue;

    const explicitMirrorId = config.MIRROR_ROLE_MAP[primaryRoleId];
    let mirrorRole: Role | null = null;
    if (explicitMirrorId) {
      const candidate = mirrorGuild.roles.cache.get(explicitMirrorId) ?? null;
      if (candidate && candidate.id !== mirrorGuild.id && !candidate.managed) {
        mirrorRole = candidate;
      }
    }
    if (!mirrorRole) {
      const targetName = primaryRole.name.trim().toLowerCase();
      const matches = Array.from(mirrorGuild.roles.cache.values()).filter(
        (r) => r.id !== mirrorGuild.id && !r.managed && r.name.trim().toLowerCase() === targetName,
      );
      if (matches.length === 1) mirrorRole = matches[0];
    }
    if (mirrorRole) {
      rankByMirrorRoleId.set(mirrorRole.id, { primaryRole, position: primaryRole.position });
    }
  }

  // 2. Build reverse map: mirrorRoleId -> division config (excludes protected rank/display roles).
  const divByMirrorRoleId = new Map<
    string,
    { name: string; primaryRoleId: string | null }
  >();
  const allPrimaryDivRoleIds = new Set<string>();
  for (const div of divisions) {
    const name = typeof div.name === "string" ? div.name.trim() : "";
    if (!name) continue;
    const rawPrimary = div.discordRoleId?.trim() || null;
    const safePrimary =
      rawPrimary && !protectedSet.has(rawPrimary) ? rawPrimary : null;
    if (safePrimary) allPrimaryDivRoleIds.add(safePrimary);

    let mirrorRole: Role | null = null;
    const explicitSettingId = div.mirrorDiscordRoleId?.trim() || null;
    const explicitMapId = safePrimary ? config.MIRROR_ROLE_MAP[safePrimary] : undefined;
    const explicitId = explicitSettingId || explicitMapId;
    if (explicitId) {
      const candidate = mirrorGuild.roles.cache.get(explicitId) ?? null;
      if (candidate && candidate.id !== mirrorGuild.id && !candidate.managed) {
        mirrorRole = candidate;
      }
    }
    if (!mirrorRole) {
      const targetName = name.toLowerCase();
      const matches = Array.from(mirrorGuild.roles.cache.values()).filter(
        (r) => r.id !== mirrorGuild.id && !r.managed && r.name.trim().toLowerCase() === targetName,
      );
      if (matches.length === 1) mirrorRole = matches[0];
    }
    if (mirrorRole) {
      divByMirrorRoleId.set(mirrorRole.id, { name, primaryRoleId: safePrimary });
    }
  }

  for (const mirrorMember of mirrorMembers.values()) {
    if (mirrorMember.user.bot) continue;
    const primaryMember = primaryMembers.get(mirrorMember.id);
    if (!primaryMember || primaryMember.user.bot) continue;
    summary.matchedMembers += 1;

    // A. Rank role sync (highest matching APPROVED_ROLE_IDS role on secondary).
    if (canManageRoles) {
      let bestRank: { primaryRole: Role; position: number } | null = null;
      for (const mirrorRoleId of mirrorMember.roles.cache.keys()) {
        const entry = rankByMirrorRoleId.get(mirrorRoleId);
        if (entry && (!bestRank || entry.position > bestRank.position)) {
          bestRank = entry;
        }
      }

      if (bestRank) {
        let changedRank = false;
        const targetPrimaryRole = bestRank.primaryRole;
        for (const existingId of config.APPROVED_ROLE_IDS) {
          if (existingId === targetPrimaryRole.id) continue;
          if (!primaryMember.roles.cache.has(existingId)) continue;
          const oldRole = primaryGuild.roles.cache.get(existingId);
          if (oldRole && !oldRole.editable) continue;
          try {
            await primaryMember.roles.remove(existingId, "Rank sync");
            changedRank = true;
          } catch (err) {
            summary.errors += 1;
            logWarn("Pull sync failed to remove old rank role on primary", {
              userId: mirrorMember.id,
              code: getDiscordErrorCode(err),
            });
          }
        }
        if (!primaryMember.roles.cache.has(targetPrimaryRole.id) && targetPrimaryRole.editable) {
          try {
            await primaryMember.roles.add(targetPrimaryRole.id, "Rank sync");
            changedRank = true;
          } catch (err) {
            summary.errors += 1;
            logWarn("Pull sync failed to add rank role on primary", {
              userId: mirrorMember.id,
              roleName: targetPrimaryRole.name,
              code: getDiscordErrorCode(err),
            });
          }
        }
        if (changedRank) summary.rolesUpdated += 1;
      }

      // B. Division role + DB sync (first matching division on secondary).
      let matchedDiv: { name: string; primaryRoleId: string | null } | null = null;
      for (const mirrorRoleId of mirrorMember.roles.cache.keys()) {
        const entry = divByMirrorRoleId.get(mirrorRoleId);
        if (entry) {
          matchedDiv = entry;
          break;
        }
      }

      if (matchedDiv) {
        let changedDiv = false;
        for (const oldDivId of allPrimaryDivRoleIds) {
          if (oldDivId === matchedDiv.primaryRoleId) continue;
          if (!primaryMember.roles.cache.has(oldDivId)) continue;
          const oldRole = primaryGuild.roles.cache.get(oldDivId);
          if (oldRole && !oldRole.editable) continue;
          try {
            await primaryMember.roles.remove(oldDivId, "Division sync");
            changedDiv = true;
          } catch (err) {
            summary.errors += 1;
            logWarn("Pull sync failed to remove old division role on primary", {
              userId: mirrorMember.id,
              code: getDiscordErrorCode(err),
            });
          }
        }
        if (matchedDiv.primaryRoleId && !primaryMember.roles.cache.has(matchedDiv.primaryRoleId)) {
          const targetDivRole = primaryGuild.roles.cache.get(matchedDiv.primaryRoleId);
          if (targetDivRole && targetDivRole.editable) {
            try {
              await primaryMember.roles.add(matchedDiv.primaryRoleId, "Division sync");
              changedDiv = true;
            } catch (err) {
              summary.errors += 1;
              logWarn("Pull sync failed to add division role on primary", {
                userId: mirrorMember.id,
                divisionName: matchedDiv.name,
                code: getDiscordErrorCode(err),
              });
            }
          }
        }
        try {
          await GuildMembersRepo.setDivision(mirrorMember.id, matchedDiv.name);
        } catch (err) {
          summary.errors += 1;
          logWarn("Pull sync failed to save division to DB", {
            userId: mirrorMember.id,
            error: err instanceof Error ? err.message : String(err),
          });
        }
        if (changedDiv) summary.divisionsUpdated += 1;
      }
    }

    // C. Nickname sync (only when secondary has a non-empty nickname; never wipes to blank).
    if (syncNicknames && canManageNicks && primaryMember.manageable) {
      const targetNick = mirrorMember.nickname?.trim().slice(0, DISCORD_NICKNAME_MAX).trim() || null;
      const currentNick = primaryMember.nickname?.trim() || null;
      if (targetNick && targetNick !== currentNick) {
        try {
          await primaryMember.setNickname(targetNick, "Nickname sync");
          summary.nicknamesUpdated += 1;
        } catch (err) {
          summary.errors += 1;
          logWarn("Pull sync failed to update nickname on primary", {
            userId: mirrorMember.id,
            code: getDiscordErrorCode(err),
          });
        }
      }
    }
  }

  logInfo("Completed pull sync from secondary guild to primary", {
    matchedMembers: summary.matchedMembers,
    rolesUpdated: summary.rolesUpdated,
    divisionsUpdated: summary.divisionsUpdated,
    nicknamesUpdated: summary.nicknamesUpdated,
    errors: summary.errors,
    mappedRanks: rankByMirrorRoleId.size,
    mappedDivisions: divByMirrorRoleId.size,
  });

  return summary;
}
