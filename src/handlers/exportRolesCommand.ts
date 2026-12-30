import { AttachmentBuilder, ChatInputCommandInteraction, MessageFlags, PermissionFlagsBits } from "discord.js";
import { config } from "../config";
import { logError, logInfo } from "../utils/logger";

const BULK_CHUNK_SIZE = 100;
const MAX_ATTACHMENTS = 10;

interface MappedRoleInfo {
  primaryRoleName: string;
  position: number;
  allowlisted: boolean;
}

export async function handleExportRolesCommand(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  if (!interaction.guildId || interaction.guildId !== config.DISCORD_GUILD_ID) {
    await interaction.editReply({ content: "This command can only be used in the configured main server." });
    return;
  }

  if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
    await interaction.editReply({ content: "Administrator permission is required to export roles." });
    return;
  }

  const source = interaction.options.getString("source") === "primary" ? "primary" : "mirror";
  const includeDisplayOnly = interaction.options.getBoolean("include_display_only") ?? false;

  if (source === "mirror" && !config.MIRROR_GUILD_ID) {
    await interaction.editReply({
      content: "No secondary server is configured in Railway.",
    });
    return;
  }

  const targetGuildId = source === "mirror" ? config.MIRROR_GUILD_ID! : config.DISCORD_GUILD_ID;

  try {
    const primaryGuild = await interaction.client.guilds.fetch(config.DISCORD_GUILD_ID);
    const targetGuild =
      targetGuildId === primaryGuild.id
        ? primaryGuild
        : await interaction.client.guilds.fetch(targetGuildId);

    await Promise.all([
      primaryGuild.roles.fetch(),
      targetGuild.roles.fetch(),
    ]);
    const members = await targetGuild.members.fetch();

    const allowlistSet = new Set(config.APPROVED_ROLE_IDS);
    const trackedPrimaryIds = Array.from(
      new Set([
        ...config.APPROVED_ROLE_IDS,
        ...(includeDisplayOnly ? config.DISPLAY_ONLY_ROLE_IDS : []),
      ]),
    );

    // Map target-guild role IDs -> primary role names so Bulk Role Update matches cleanly.
    const roleInfoByTargetId = new Map<string, MappedRoleInfo>();
    for (const primaryRoleId of trackedPrimaryIds) {
      const primaryRole = primaryGuild.roles.cache.get(primaryRoleId);
      if (!primaryRole) continue;
      const info: MappedRoleInfo = {
        primaryRoleName: primaryRole.name,
        position: primaryRole.position,
        allowlisted: allowlistSet.has(primaryRoleId),
      };

      if (source === "primary") {
        roleInfoByTargetId.set(primaryRoleId, info);
        continue;
      }

      const explicitMirrorId = config.MIRROR_ROLE_MAP[primaryRoleId];
      if (explicitMirrorId) {
        const mappedRole = targetGuild.roles.cache.get(explicitMirrorId);
        if (mappedRole && mappedRole.id !== targetGuild.id && !mappedRole.managed) {
          roleInfoByTargetId.set(mappedRole.id, info);
        }
        continue;
      }

      const targetName = primaryRole.name.trim().toLowerCase();
      const matches = Array.from(targetGuild.roles.cache.values()).filter(
        (r) => r.id !== targetGuild.id && !r.managed && r.name.trim().toLowerCase() === targetName,
      );
      if (matches.length === 1) {
        roleInfoByTargetId.set(matches[0].id, info);
      }
    }

    if (roleInfoByTargetId.size === 0) {
      await interaction.editReply({
        content:
          "No matching roles were found. Make sure `APPROVED_ROLE_IDS` is set and role names match (or configure `MIRROR_ROLE_MAP` in Railway).",
      });
      return;
    }

    const entries: Array<{ userId: string; role: string; reason: string; position: number }> = [];
    for (const member of members.values()) {
      if (member.user.bot) continue;
      let best: MappedRoleInfo | null = null;
      for (const roleId of member.roles.cache.keys()) {
        const info = roleInfoByTargetId.get(roleId);
        if (!info) continue;
        if (!best || info.position > best.position) {
          best = info;
        }
      }
      if (!best) continue;
      entries.push({
        userId: member.id,
        role: best.primaryRoleName,
        reason: "Sync",
        position: best.position,
      });
    }

    entries.sort((a, b) => b.position - a.position || a.userId.localeCompare(b.userId));
    const cleanEntries = entries.map(({ userId, role, reason }) => ({ userId, role, reason }));

    if (cleanEntries.length === 0) {
      await interaction.editReply({
        content: "No non-bot members currently hold a matched tracked role.",
      });
      return;
    }

    const dateStamp = new Date().toISOString().slice(0, 10);
    const prefix = source === "mirror" ? "mirror-roles" : "primary-roles";
    const files: AttachmentBuilder[] = [];
    const totalChunks = Math.ceil(cleanEntries.length / BULK_CHUNK_SIZE);
    const emittedChunks = Math.min(totalChunks, MAX_ATTACHMENTS);

    for (let i = 0; i < emittedChunks; i += 1) {
      const slice = cleanEntries.slice(i * BULK_CHUNK_SIZE, (i + 1) * BULK_CHUNK_SIZE);
      const filename =
        totalChunks === 1
          ? `${prefix}-${dateStamp}.json`
          : `${prefix}-${dateStamp}-part${i + 1}.json`;
      files.push(
        new AttachmentBuilder(Buffer.from(JSON.stringify(slice, null, 2), "utf8"), { name: filename }),
      );
    }

    logInfo("Admin exported userId role JSON via slash command", {
      actorId: interaction.user.id,
      source,
      memberCount: cleanEntries.length,
      roleCount: roleInfoByTargetId.size,
      chunks: emittedChunks,
    });

    const truncationNote =
      totalChunks > MAX_ATTACHMENTS
        ? `\n*Note: truncated at ${MAX_ATTACHMENTS * BULK_CHUNK_SIZE} members (Discord 10-file limit).*`
        : "";

    await interaction.editReply({
      content: `Exported **${cleanEntries.length}** member(s) across **${roleInfoByTargetId.size}** matched role(s) in **${emittedChunks}** file(s) (100/file, ready for **Bulk Role Update**).${truncationNote}`,
      files,
      allowedMentions: { parse: [] },
    });
  } catch (err) {
    logError("Failed to export roles JSON via /export_roles", err, {
      actorId: interaction.user.id,
      source,
    });
    await interaction.editReply({
      content: "Failed to export roles right now. Check bot permissions and Railway logs.",
    });
  }
}
