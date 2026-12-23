import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChatInputCommandInteraction,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";
import { CustomIds, SNOWFLAKE_RE } from "../customIds";

export const data = new SlashCommandBuilder()
  .setName("setup_ticket")
  .setDescription("Deploy or edit the faction membership application panel in this channel.")
  .addStringOption((option) =>
    option
      .setName("message_id")
      .setDescription("Optional existing panel message ID to edit in place instead of posting a new panel.")
      .setRequired(false),
  )
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .setContexts(InteractionContextType.Guild);

function getDiscordErrorCode(err: unknown): number | undefined {
  if (typeof err !== "object" || err === null) return undefined;
  const candidate = err as { code?: unknown; rawError?: { code?: unknown } };
  if (typeof candidate.code === "number") return candidate.code;
  if (typeof candidate.rawError?.code === "number") return candidate.rawError.code;
  return undefined;
}

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const [{ config }, { buildPanelEmbed }, { logError, logInfo }] = await Promise.all([
    import("../config"),
    import("../utils/embeds"),
    import("../utils/logger"),
  ]);

  if (!interaction.guild || interaction.guildId !== config.DISCORD_GUILD_ID) {
    await interaction.reply({
      content: "This command can only be used in the configured server.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  // Defense in depth: server owners can override Discord command permissions,
  // so re-check Administrator server-side on every invocation.
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
    await interaction.reply({
      content: "Only administrators can deploy or update the application panel.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const channel = interaction.channel;
  if (!channel || !channel.isTextBased() || channel.isDMBased() || !("send" in channel)) {
    await interaction.reply({
      content: "This command must be used in a server text, announcement, or thread channel.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const targetMessageId = interaction.options.getString("message_id")?.trim() || null;
  if (targetMessageId && !SNOWFLAKE_RE.test(targetMessageId)) {
    await interaction.reply({
      content: "That `message_id` is not a valid Discord message ID.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  try {
    const botMember = await interaction.guild.members.fetchMe();
    const perms = channel.permissionsFor(botMember);
    const requiredPerms: Array<{ flag: bigint; label: string }> = [
      { flag: PermissionFlagsBits.ViewChannel, label: "View Channel" },
      { flag: PermissionFlagsBits.SendMessages, label: "Send Messages" },
      { flag: PermissionFlagsBits.EmbedLinks, label: "Embed Links" },
    ];
    if (targetMessageId) {
      requiredPerms.push({ flag: PermissionFlagsBits.ReadMessageHistory, label: "Read Message History" });
    }

    const missing = requiredPerms.filter((p) => !perms?.has(p.flag)).map((p) => p.label);
    if (missing.length > 0) {
      await interaction.editReply({
        content: `I'm missing required permissions in ${channel}: **${missing.join(", ")}**.`,
      });
      return;
    }

    const payload = {
      embeds: [buildPanelEmbed(config.AGREEMENT_VERSION)],
      components: [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder().setCustomId(CustomIds.applyButton).setLabel("Apply Now").setStyle(ButtonStyle.Primary),
        ),
      ],
    };

    if (targetMessageId) {
      let existingMessage;
      try {
        existingMessage = await channel.messages.fetch(targetMessageId);
      } catch (err) {
        const code = getDiscordErrorCode(err);
        if (code === 10008) {
          await interaction.editReply({
            content: `Could not find a message with ID \`${targetMessageId}\` in ${channel}.`,
          });
          return;
        }
        throw err;
      }

      if (existingMessage.author.id !== interaction.client.user.id) {
        await interaction.editReply({
          content: "I can only edit application panel messages that I originally sent.",
        });
        return;
      }

      await existingMessage.edit(payload);
      logInfo("Application panel updated", {
        correlationId: interaction.id,
        channelId: channel.id,
        messageId: existingMessage.id,
        actorId: interaction.user.id,
      });
      await interaction.editReply({
        content: `Application panel updated: ${existingMessage.url}`,
      });
      return;
    }

    const sent = await channel.send(payload);
    logInfo("Application panel deployed", {
      correlationId: interaction.id,
      channelId: channel.id,
      messageId: sent.id,
      actorId: interaction.user.id,
    });
    await interaction.editReply({
      content: `Application panel deployed: ${sent.url}`,
    });
  } catch (err) {
    const code = getDiscordErrorCode(err);
    logError("Failed to deploy or update application panel", err, {
      correlationId: interaction.id,
      channelId: channel.id,
      targetMessageId,
      code,
    });
    const detail = code === 50013 ? " Missing permissions in this channel." : code === 50001 ? " Missing access to this channel." : "";
    await interaction.editReply({
      content: `I couldn't ${targetMessageId ? "update" : "deploy"} the application panel.${detail} Please check my channel permissions and try again.`,
    });
  }
}
