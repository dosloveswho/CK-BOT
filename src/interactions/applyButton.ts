import {
  ButtonInteraction,
  ChannelType,
  OverwriteType,
  PermissionFlagsBits,
  TextChannel,
} from "discord.js";
import { config } from "../config";
import { ApplicationsRepo } from "../db/applicationsRepo";
import { TicketsRepo } from "../db/ticketsRepo";
import { buildApplicationChannelName } from "../utils/channelNaming";
import { buildCkAgreementEmbed } from "../utils/embeds";
import { logError, logInfo, postToLogChannel } from "../utils/logger";
import { buildLogEmbed } from "../utils/embeds";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from "discord.js";
import { CustomIds } from "../customIds";

// In-memory guard against the same user double-clicking before the first
// click's DB write has landed. The authoritative check is still the DB query
// below; this only closes the race window for near-simultaneous clicks.
const inFlight = new Set<string>();

export async function handleApplyButton(interaction: ButtonInteraction): Promise<void> {
  const userId = interaction.user.id;

  if (inFlight.has(userId)) {
    await interaction.reply({
      content: "Your application is already being processed. Please wait a moment.",
      ephemeral: true,
    });
    return;
  }

  inFlight.add(userId);
  await interaction.deferReply({ ephemeral: true });

  try {
    const guild = interaction.guild;
    if (!guild) {
      await interaction.editReply({ content: "This action can only be used inside a server." });
      return;
    }

    let existingTicket = await TicketsRepo.findActiveByApplicant(userId);

    // Self-heal: if the DB still thinks there's an open ticket but the Discord
    // channel for it no longer exists (e.g. someone deleted it directly
    // instead of using Close Ticket), don't leave the applicant stuck forever.
    // Close out the stale records and let them start a fresh application.
    if (existingTicket) {
      const channelStillExists = await guild.channels.fetch(existingTicket.channel_id).catch(() => null);
      if (!channelStillExists) {
        logInfo("Found ticket with a missing channel; auto-closing stale records", {
          userId,
          channelId: existingTicket.channel_id,
        });
        await TicketsRepo.close(existingTicket.channel_id, "system:channel-deleted", null).catch((err) =>
          logError("Failed to auto-close stale ticket record", err),
        );
        if (existingTicket.application_id) {
          await ApplicationsRepo.markOrphaned(existingTicket.application_id, "Ticket channel was deleted outside the bot.").catch(
            (err) => logError("Failed to auto-decline stale application record", err),
          );
        }
        existingTicket = null;
      }
    }

    const existingApplication = await ApplicationsRepo.findActiveByUser(userId);

    if (existingTicket || existingApplication) {
      const channelMention = existingTicket ? `<#${existingTicket.channel_id}>` : "your existing ticket";
      await interaction.editReply({
        content: `You already have an ongoing application in ${channelMention}. Please continue there.`,
      });
      return;
    }

    const category = await guild.channels.fetch(config.TICKET_CATEGORY_ID).catch(() => null);
    if (!category || category.type !== ChannelType.GuildCategory) {
      await interaction.editReply({
        content: "The ticket category is not configured correctly. Please contact an administrator.",
      });
      logError("TICKET_CATEGORY_ID does not resolve to a valid category channel");
      return;
    }

    const channelName = buildApplicationChannelName(interaction.user.username);

    let channel: TextChannel;
    try {
      channel = await guild.channels.create({
        name: channelName,
        type: ChannelType.GuildText,
        parent: category.id,
        permissionOverwrites: [
          {
            id: guild.roles.everyone.id,
            deny: [PermissionFlagsBits.ViewChannel],
            type: OverwriteType.Role,
          },
          {
            id: userId,
            allow: [
              PermissionFlagsBits.ViewChannel,
              PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.ReadMessageHistory,
              PermissionFlagsBits.AttachFiles,
              PermissionFlagsBits.EmbedLinks,
            ],
            type: OverwriteType.Member,
          },
          {
            id: config.VERIFIED_ROLE_ID,
            allow: [
              PermissionFlagsBits.ViewChannel,
              PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.ReadMessageHistory,
              PermissionFlagsBits.ManageMessages,
            ],
            type: OverwriteType.Role,
          },
          {
            id: guild.members.me!.id,
            allow: [
              PermissionFlagsBits.ViewChannel,
              PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.ReadMessageHistory,
              PermissionFlagsBits.ManageChannels,
              PermissionFlagsBits.ManageMessages,
              PermissionFlagsBits.AttachFiles,
              PermissionFlagsBits.EmbedLinks,
            ],
            type: OverwriteType.Member,
          },
        ],
      });
    } catch (err) {
      logError("Failed to create ticket channel", err);
      await interaction.editReply({
        content: "I couldn't create a ticket channel. Please check my permissions or contact an administrator.",
      });
      return;
    }

    let applicationId: string;
    try {
      const application = await ApplicationsRepo.create(userId, interaction.user.username);
      applicationId = application.id;
      await TicketsRepo.create(channel.id, userId, applicationId);
    } catch (err) {
      logError("Failed to persist application/ticket, rolling back channel", err);
      await channel.delete("Rollback: database insert failed after channel creation").catch(() => undefined);
      await interaction.editReply({
        content: "Something went wrong saving your application. Please try again, or contact staff if this persists.",
      });
      return;
    }

    await channel.send({
      content: `<@${userId}>`,
      embeds: [buildCkAgreementEmbed(config.AGREEMENT_VERSION)],
      components: [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder().setCustomId(CustomIds.agreeButton).setLabel("Agree and Continue").setStyle(ButtonStyle.Success),
          new ButtonBuilder().setCustomId(CustomIds.declineButton).setLabel("Decline Agreement").setStyle(ButtonStyle.Danger),
        ),
      ],
    });

    await interaction.editReply({ content: `Your application ticket has been created: ${channel}` });

    logInfo("Application ticket created", { userId, channelId: channel.id, applicationId });
    await postToLogChannel(
      interaction.client,
      buildLogEmbed("Application Created", {
        Applicant: `<@${userId}> (${interaction.user.username})`,
        "Applicant Discord ID": userId,
        "Ticket Channel": `<#${channel.id}>`,
        "Application ID": applicationId,
      }),
    );
  } finally {
    inFlight.delete(userId);
  }
}
