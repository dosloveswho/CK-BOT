import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonInteraction,
  ButtonStyle,
  ChatInputCommandInteraction,
  MessageFlags,
  TextChannel,
} from "discord.js";
import { CustomIds } from "../customIds";
import { ApplicationsRepo } from "../db/applicationsRepo";
import { StaffActionsRepo } from "../db/staffActionsRepo";
import { TicketsRepo } from "../db/ticketsRepo";
import { generateAndUploadTranscript, notifyTranscriptFailure } from "../transcripts/generateTranscript";
import { buildLogEmbed, COLORS, formatDiscordTimestamp } from "../utils/embeds";
import { logError, logWarn, postToLogChannel } from "../utils/logger";
import { escapeMarkdownAndLinks } from "../utils/sanitize";
import {
  CHANNEL_DELETE_DELAY_MS,
  disableButtonsOnMessage,
  DISCORD_ERROR_UNKNOWN_CHANNEL,
  extractDiscordErrorCode,
  fetchTargetMemberDetailed,
  loadAuthorizedStaffContext,
  safeRespondEphemeral,
  sendMemberDmSafe,
} from "./_shared";

const CANCEL_CLOSE_BUTTON_IDS = new Set<string>([CustomIds.closeCancelButton]);

// Active countdown timers keyed by ticket ID so Cancel Close and graceful shutdown can clear them.
const pendingDeleteTimers = new Map<string, NodeJS.Timeout>();

/** Clears all in-process channel deletion timers (called during graceful shutdown; restart sweep finishes pending_delete_at). */
export function clearAllPendingCloseTimers(): void {
  for (const timer of pendingDeleteTimers.values()) {
    clearTimeout(timer);
  }
  pendingDeleteTimers.clear();
}

async function promptCloseConfirmation(interaction: ButtonInteraction | ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const guild = interaction.guild;
  const channel = interaction.channel;
  if (!guild || !channel || !(channel instanceof TextChannel)) {
    await safeRespondEphemeral(interaction, "This action can only be used inside a server application ticket channel.");
    return;
  }

  const ctx = await loadAuthorizedStaffContext(guild, interaction.user.id, channel.id, {
    requireOpenTicket: true,
    requireApplication: false,
  });
  if (!ctx.ok) {
    await safeRespondEphemeral(interaction, ctx.reason);
    return;
  }

  await interaction.editReply({
    content: "Are you sure you want to close this ticket? This will archive a transcript and schedule channel deletion in 10 seconds.",
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(CustomIds.closeConfirmButton)
          .setLabel("Confirm Close")
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId(CustomIds.closeCancelButton)
          .setLabel("Cancel")
          .setStyle(ButtonStyle.Secondary),
      ),
    ],
    allowedMentions: { parse: [] },
  });
}

export async function handleCloseTicketButton(interaction: ButtonInteraction): Promise<void> {
  await promptCloseConfirmation(interaction);
}

/** Entry point for the /close slash command. */
export async function handleCloseTicketCommand(interaction: ChatInputCommandInteraction): Promise<void> {
  await promptCloseConfirmation(interaction);
}

// Backwards-compatible aliases for callers using the previous export names.
export const handleCloseButton = handleCloseTicketButton;
export const handleCloseCommand = handleCloseTicketCommand;

/**
 * Handles both:
 * 1) Cancel on the ephemeral confirmation prompt (ticket OPEN)
 * 2) Cancel Close on the in-channel 10s deletion countdown (ticket CLOSED with pending_delete_at)
 */
export async function handleCloseCancelButton(interaction: ButtonInteraction): Promise<void> {
  await interaction.deferUpdate();

  const guild = interaction.guild;
  const channel = interaction.channel;
  if (!guild || !channel || !(channel instanceof TextChannel)) {
    await interaction.followUp({
      content: "This action can only be used inside a server application ticket channel.",
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
    return;
  }

  const ctx = await loadAuthorizedStaffContext(guild, interaction.user.id, channel.id, {
    requireOpenTicket: false,
    requireApplication: false,
  });
  if (!ctx.ok) {
    await interaction.followUp({
      content: ctx.reason,
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
    return;
  }

  const ticket = ctx.ticket;

  if (ticket.status === "OPEN") {
    await interaction.editReply({ content: "Close cancelled.", components: [], allowedMentions: { parse: [] } });
    return;
  }

  if (ticket.status === "CLOSING") {
    await interaction.followUp({
      content: "This ticket is currently generating its transcript and cannot be cancelled right now.",
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
    return;
  }

  // CLOSED ticket: cancel scheduled channel deletion if still pending.
  const existingTimer = pendingDeleteTimers.get(ticket.id);
  const hadTimer = existingTimer !== undefined;
  if (existingTimer) {
    clearTimeout(existingTimer);
    pendingDeleteTimers.delete(ticket.id);
  }

  let cleared = false;
  try {
    cleared = await TicketsRepo.clearPendingDelete(ticket.id);
  } catch (err) {
    logError("Failed to clear pending_delete_at during Cancel Close", err, { ticketId: ticket.id, channelId: channel.id });
    await interaction.followUp({
      content: "Cancelled the local countdown, but failed to update the database flag. Please check logs before restarting.",
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
    return;
  }

  await disableButtonsOnMessage(interaction.message, CANCEL_CLOSE_BUTTON_IDS);

  if (!hadTimer && !cleared) {
    await interaction.followUp({
      content: "Scheduled channel deletion was already cancelled or completed.",
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
    return;
  }

  if (ticket.application_id) {
    await StaffActionsRepo.record(
      ticket.application_id,
      interaction.user.id,
      interaction.user.username,
      "CLOSE_CANCELLED",
      "Scheduled channel deletion cancelled by staff",
      { channel_id: channel.id, ticket_id: ticket.id },
    ).catch((err) =>
      logWarn("Failed to record CLOSE_CANCELLED audit entry", {
        ticketId: ticket.id,
        applicationId: ticket.application_id,
        error: err instanceof Error ? err.message : String(err),
      }),
    );
  }

  await channel
    .send({
      content: `⏹️ Scheduled channel deletion was cancelled by <@${interaction.user.id}>. This ticket remains **CLOSED** and its transcript is archived — delete this channel manually when ready.`,
      allowedMentions: { parse: [] },
    })
    .catch(() => undefined);

  await interaction.followUp({
    content: "Channel deletion cancelled. The ticket remains CLOSED with its transcript archived.",
    flags: MessageFlags.Ephemeral,
    allowedMentions: { parse: [] },
  });
}

export async function handleCloseConfirmButton(interaction: ButtonInteraction): Promise<void> {
  await interaction.deferUpdate();

  const guild = interaction.guild;
  const channel = interaction.channel;
  if (!guild || !channel || !(channel instanceof TextChannel)) {
    await interaction.followUp({
      content: "This action can only be used inside a server application ticket channel.",
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
    return;
  }

  const ctx = await loadAuthorizedStaffContext(guild, interaction.user.id, channel.id, {
    requireOpenTicket: true,
    requireApplication: false,
  });
  if (!ctx.ok) {
    await interaction.editReply({ content: ctx.reason, components: [], allowedMentions: { parse: [] } });
    return;
  }

  const ticket = ctx.ticket;

  // Atomic OPEN -> CLOSING lock prevents duplicate transcript generation/uploads from concurrent clicks.
  let locked: boolean;
  try {
    locked = await TicketsRepo.beginClosing(ticket.id);
  } catch (err) {
    logError("Failed to lock ticket into CLOSING state", err, { ticketId: ticket.id, channelId: channel.id });
    await interaction.editReply({
      content: "Could not start closing this ticket due to a database error. Please try again.",
      components: [],
      allowedMentions: { parse: [] },
    });
    return;
  }

  if (!locked) {
    await interaction.editReply({
      content: "This ticket is already being closed or has already been closed.",
      components: [],
      allowedMentions: { parse: [] },
    });
    return;
  }

  await interaction.editReply({
    content: "Closing ticket and generating transcript…",
    components: [],
    allowedMentions: { parse: [] },
  });

  let closedInDb = false;
  try {
    const application = ticket.application_id ? await ApplicationsRepo.getById(ticket.application_id) : null;
    const transcriptResult = await generateAndUploadTranscript(
      interaction.client,
      channel,
      ticket,
      application,
      interaction.user.id,
    );

    if (!transcriptResult.success) {
      await TicketsRepo.cancelClosing(ticket.id).catch((revertErr) =>
        logError("Failed to revert ticket from CLOSING to OPEN after transcript error", revertErr, { ticketId: ticket.id }),
      );
      await notifyTranscriptFailure(interaction.client, channel, transcriptResult.error ?? "unknown error");
      await interaction.followUp({
        content: `⚠️ Failed to generate or deliver the transcript (${escapeMarkdownAndLinks(transcriptResult.error ?? "unknown error")}). The ticket was **not** closed. Please retry.`,
        flags: MessageFlags.Ephemeral,
        allowedMentions: { parse: [] },
      });
      return;
    }

    const closedAtIso = new Date().toISOString();
    const pendingDeleteAt = new Date(Date.now() + CHANNEL_DELETE_DELAY_MS).toISOString();
    const transcriptUrl = transcriptResult.transcriptUrl ?? transcriptResult.messageUrl ?? null;

    closedInDb = await TicketsRepo.close(channel.id, interaction.user.id, {
      transcriptUrl,
      transcriptStoragePath: transcriptResult.storagePath ?? null,
      transcriptMessageCount: transcriptResult.messageCount ?? null,
      transcriptSizeBytes: transcriptResult.sizeBytes ?? null,
      pendingDeleteAt,
    });

    if (!closedInDb) {
      await interaction.followUp({
        content: "This ticket was already closed by someone else.",
        flags: MessageFlags.Ephemeral,
        allowedMentions: { parse: [] },
      });
      return;
    }

    if (ticket.application_id) {
      await StaffActionsRepo.record(
        ticket.application_id,
        interaction.user.id,
        interaction.user.username,
        "CLOSED",
        null,
        {
          channel_id: channel.id,
          ticket_id: ticket.id,
          transcript_url: transcriptUrl,
          part_count: transcriptResult.partCount ?? 1,
        },
      ).catch((err) =>
        logWarn("Failed to record CLOSED audit entry (ticket already closed in DB)", {
          ticketId: ticket.id,
          applicationId: ticket.application_id,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    }

    // Brief applicant DM status summary (intentionally excludes transcript file/link).
    const staffWarnings: string[] = [];
    let dmStatus = "Member Left Server";
    const targetFetch = await fetchTargetMemberDetailed(guild, ticket.applicant_id);
    if (targetFetch.status === "not_found") {
      staffWarnings.push("Applicant is no longer in this server; no closing DM was sent.");
    } else if (targetFetch.status === "error") {
      dmStatus = "Member Fetch Failed";
      staffWarnings.push("Could not reach the applicant for a closing DM due to a temporary Discord error.");
    } else {
      const ticketLabel = `#${String(ticket.ticket_number).padStart(4, "0")}`;
      const statusSummary = application ? ` (Application Status: **${application.status}**)` : "";
      const dmResult = await sendMemberDmSafe(
        targetFetch.member,
        `Your faction application ticket **${ticketLabel}** has been **CLOSED**${statusSummary} on ${formatDiscordTimestamp(closedAtIso, "f")}. If you have questions, please reach out to faction staff.`,
      );
      if (dmResult.dmSent) {
        dmStatus = "Sent";
      } else if (dmResult.dmDisabled) {
        dmStatus = "DMs Closed";
        staffWarnings.push("⚠️ Applicant has DMs disabled and could not be notified privately about the ticket closure.");
      } else {
        dmStatus = "Failed";
        staffWarnings.push("⚠️ Failed to DM the applicant about the ticket closure.");
      }
    }

    const countdownSeconds = Math.round(CHANNEL_DELETE_DELAY_MS / 1000);
    await channel
      .send({
        embeds: [
          buildLogEmbed(
            "Ticket Closed",
            {
              "Closed By": `<@${interaction.user.id}>`,
              "Closed At": formatDiscordTimestamp(closedAtIso, "f"),
              "Ticket Number": `#${String(ticket.ticket_number).padStart(4, "0")}`,
              Transcript: transcriptUrl ?? "Archived in log channel",
              Note: `This channel will be deleted ${formatDiscordTimestamp(pendingDeleteAt, "R")} (${countdownSeconds}s). Click **Cancel Close** to keep this channel open.`,
            },
            COLORS.declined,
          ),
        ],
        components: [
          new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
              .setCustomId(CustomIds.closeCancelButton)
              .setLabel("Cancel Close")
              .setStyle(ButtonStyle.Secondary),
          ),
        ],
        allowedMentions: { parse: [] },
      })
      .catch((err) => logWarn("Failed to post closing countdown message in ticket", { channelId: channel.id, error: String(err) }));

    if (staffWarnings.length > 0) {
      await channel
        .send({
          content: staffWarnings.join("\n"),
          allowedMentions: { parse: [] },
        })
        .catch(() => undefined);
    }

    await postToLogChannel(
      interaction.client,
      buildLogEmbed(
        "Application Ticket Closed",
        {
          "Ticket Channel": `#${escapeMarkdownAndLinks(channel.name)}`,
          "Ticket Number": `#${String(ticket.ticket_number).padStart(4, "0")}`,
          "Applicant Discord ID": ticket.applicant_id,
          "Application ID": application?.id ?? "—",
          "Closed By": `<@${interaction.user.id}>`,
          "DM Status": dmStatus,
          Transcript: transcriptUrl ?? "—",
          Parts: String(transcriptResult.partCount ?? 1),
        },
        COLORS.declined,
      ),
    );

    const followUpLines = [
      `Ticket closed successfully. This channel will be deleted in ${countdownSeconds} seconds (click **Cancel Close** in the channel to abort).`,
      ...staffWarnings,
    ];
    await interaction
      .followUp({ content: followUpLines.join("\n"), flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } })
      .catch(() => undefined);

    const timer = setTimeout(() => {
      pendingDeleteTimers.delete(ticket.id);
      void (async () => {
        try {
          await channel.delete(`Ticket closed by ${interaction.user.username} (${interaction.user.id})`);
        } catch (err) {
          if (extractDiscordErrorCode(err) !== DISCORD_ERROR_UNKNOWN_CHANNEL) {
            logError("Failed to delete ticket channel after closing (DB close already recorded)", err, {
              channelId: channel.id,
              ticketId: ticket.id,
            });
          }
        } finally {
          await TicketsRepo.clearPendingDelete(ticket.id).catch((clearErr) =>
            logWarn("Failed to clear pending_delete_at after channel deletion", {
              ticketId: ticket.id,
              error: clearErr instanceof Error ? clearErr.message : String(clearErr),
            }),
          );
        }
      })();
    }, CHANNEL_DELETE_DELAY_MS);
    pendingDeleteTimers.set(ticket.id, timer);
  } catch (err) {
    logError("Unhandled error while closing ticket", err, { ticketId: ticket.id, channelId: channel.id, closedInDb });
    if (!closedInDb) {
      await TicketsRepo.cancelClosing(ticket.id).catch((revertErr) =>
        logError("Failed to revert ticket from CLOSING to OPEN after error", revertErr, { ticketId: ticket.id }),
      );
      await interaction
        .followUp({
          content: "Something went wrong closing this ticket. It has been reopened so you can retry.",
          flags: MessageFlags.Ephemeral,
          allowedMentions: { parse: [] },
        })
        .catch(() => undefined);
    } else {
      await interaction
        .followUp({
          content: "The ticket was closed in the database, but a follow-up step failed. Check logs for details.",
          flags: MessageFlags.Ephemeral,
          allowedMentions: { parse: [] },
        })
        .catch(() => undefined);
    }
  }
}
