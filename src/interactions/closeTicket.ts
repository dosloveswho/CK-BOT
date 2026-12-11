import { ActionRowBuilder, ButtonBuilder, ButtonInteraction, ButtonStyle, ChatInputCommandInteraction, TextChannel } from "discord.js";
import { ApplicationsRepo } from "../db/applicationsRepo";
import { TicketsRepo } from "../db/ticketsRepo";
import { PermissionHandler } from "../utils/permissions";
import { CustomIds } from "../customIds";
import { buildClosedChannelName } from "../utils/channelNaming";
import { generateAndUploadTranscript, notifyTranscriptFailure } from "../transcripts/generateTranscript";
import { buildLogEmbed } from "../utils/embeds";
import { config } from "../config";
import { logError, postToLogChannel } from "../utils/logger";

/**
 * Shared by the "Close Ticket" button and the /close slash command: both are
 * just different ways to reach the same confirm/cancel prompt, and the actual
 * close logic (handleCloseConfirmButton) re-validates everything server-side
 * regardless of how it was reached.
 */
async function promptCloseConfirmation(interaction: ButtonInteraction | ChatInputCommandInteraction): Promise<void> {
  const guild = interaction.guild;
  if (!guild) return;

  const ticket = await TicketsRepo.getByChannelId(interaction.channelId ?? "");
  const permCheck = await PermissionHandler.validateStaffAction(guild, interaction.user.id, ticket);
  if (!permCheck.allowed) {
    await interaction.reply({ content: permCheck.reason ?? "You are not permitted to do this.", ephemeral: true });
    return;
  }

  await interaction.reply({
    content: "Are you sure you want to close this ticket? This will generate a transcript and remove applicant access.",
    ephemeral: true,
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(CustomIds.closeConfirmButton).setLabel("Confirm Close").setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId(CustomIds.closeCancelButton).setLabel("Cancel").setStyle(ButtonStyle.Secondary),
      ),
    ],
  });
}

export async function handleCloseButton(interaction: ButtonInteraction): Promise<void> {
  await promptCloseConfirmation(interaction);
}

/** Entry point for the /close slash command. */
export async function handleCloseCommand(interaction: ChatInputCommandInteraction): Promise<void> {
  await promptCloseConfirmation(interaction);
}

export async function handleCloseCancelButton(interaction: ButtonInteraction): Promise<void> {
  await interaction.update({ content: "Close cancelled.", components: [] });
}

export async function handleCloseConfirmButton(interaction: ButtonInteraction): Promise<void> {
  const guild = interaction.guild;
  const channel = interaction.channel;
  if (!guild || !channel || !(channel instanceof TextChannel)) return;

  // Re-validate: role/ownership/open-state could have changed since the confirm prompt was shown.
  const ticket = await TicketsRepo.getByChannelId(channel.id);
  const permCheck = await PermissionHandler.validateStaffAction(guild, interaction.user.id, ticket);
  if (!permCheck.allowed) {
    await interaction.update({ content: permCheck.reason ?? "You are not permitted to do this.", components: [] });
    return;
  }

  // Idempotency guard: if it's already closed (e.g. double-confirm click), stop here cleanly.
  if (ticket!.status !== "OPEN") {
    await interaction.update({ content: "This ticket has already been closed.", components: [] });
    return;
  }

  await interaction.update({ content: "Closing ticket and generating transcript…", components: [] });

  const application = ticket!.application_id ? await ApplicationsRepo.getById(ticket!.application_id) : null;
  const transcriptResult = await generateAndUploadTranscript(interaction.client, channel, ticket!, application, interaction.user.id);

  if (!transcriptResult.success) {
    await notifyTranscriptFailure(interaction.client, channel, transcriptResult.error ?? "unknown error");
    await interaction.followUp({
      content: `⚠️ Failed to generate or deliver the transcript (${transcriptResult.error ?? "unknown error"}). The ticket was **not** closed. Please retry.`,
      ephemeral: true,
    });
    return;
  }

  const closed = await TicketsRepo.close(channel.id, interaction.user.id, transcriptResult.messageUrl ?? null);
  if (!closed) {
    // Someone else closed it between our check and now; transcript was already delivered once above, which is an
    // acceptable, logged duplicate in this rare race rather than losing the transcript entirely.
    await interaction.followUp({ content: "This ticket was already closed by someone else.", ephemeral: true });
    return;
  }

  try {
    await channel.setName(buildClosedChannelName(channel.name.replace(/^application-/, "")));
    await channel.permissionOverwrites.edit(ticket!.applicant_id, {
      ViewChannel: false,
    });
    await channel.permissionOverwrites.edit(config.VERIFIED_ROLE_ID, {
      ViewChannel: true,
      SendMessages: true,
      ReadMessageHistory: true,
      ManageMessages: true,
    });
    await channel.permissionOverwrites.edit(guild.members.me!.id, {
      ViewChannel: true,
      SendMessages: true,
      ReadMessageHistory: true,
      ManageChannels: true,
      ManageMessages: true,
    });
  } catch (err) {
    logError("Failed to update channel name/permissions after closing (DB close already recorded)", err);
  }

  await channel.send({
    embeds: [
      buildLogEmbed(
        "Ticket Closed",
        {
          "Closed By": `<@${interaction.user.id}>`,
          "Closed At": new Date().toISOString(),
          Transcript: transcriptResult.messageUrl ?? "—",
        },
        0x747f8d,
      ),
    ],
  }).catch(() => undefined);

  await postToLogChannel(
    interaction.client,
    buildLogEmbed(
      "Application Ticket Closed",
      {
        "Ticket Channel": `<#${channel.id}>`,
        "Applicant Discord ID": ticket!.applicant_id,
        "Application ID": application?.id ?? "—",
        "Closed By": `<@${interaction.user.id}>`,
        Transcript: transcriptResult.messageUrl ?? "—",
      },
      0x747f8d,
    ),
  );

  await interaction.followUp({ content: "Ticket closed successfully.", ephemeral: true }).catch(() => undefined);
}
