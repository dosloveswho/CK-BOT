import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonInteraction,
  ButtonStyle,
  ChatInputCommandInteraction,
  Client,
  Guild,
  MessageFlags,
  PermissionFlagsBits,
  TextChannel,
  User,
} from "discord.js";
import { buildCloseAllConfirmId, CloseAllScope, CustomIds } from "../customIds";
import { ApplicationRow, TicketRow } from "../types";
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
const CLOSE_ALL_PAUSE_MS = 1_000;
const CLOSE_ALL_MAX_ERROR_LINES = 10;

// Active countdown timers keyed by ticket ID so Cancel Close and graceful shutdown can clear them.
const pendingDeleteTimers = new Map<string, NodeJS.Timeout>();

// Prevents concurrent /close_all runs in the same guild.
let isCloseAllRunning = false;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

type CloseTicketCoreResult =
  | { ok: true; staffWarnings: string[]; dmStatus: string; transcriptUrl: string | null }
  | { ok: false; reason: "already_closing" | "already_closed" | "transcript_failed" | "error"; message: string };

async function executeSingleTicketClose(
  client: Client,
  guild: Guild,
  channel: TextChannel,
  ticket: TicketRow,
  application: ApplicationRow | null,
  actingUser: User,
): Promise<CloseTicketCoreResult> {
  let locked: boolean;
  try {
    locked = await TicketsRepo.beginClosing(ticket.id);
  } catch (err) {
    logError("Failed to lock ticket into CLOSING state", err, { ticketId: ticket.id, channelId: channel.id });
    return {
      ok: false,
      reason: "error",
      message: "Could not start closing this ticket due to a database error. Please try again.",
    };
  }
  if (!locked) {
    return {
      ok: false,
      reason: "already_closing",
      message: "This ticket is already being closed or has already been closed.",
    };
  }

  let closedInDb = false;
  try {
    const transcriptResult = await generateAndUploadTranscript(
      client,
      channel,
      ticket,
      application,
      actingUser.id,
    );

    if (!transcriptResult.success) {
      await TicketsRepo.cancelClosing(ticket.id).catch((revertErr) =>
        logError("Failed to revert ticket from CLOSING to OPEN after transcript error", revertErr, { ticketId: ticket.id }),
      );
      await notifyTranscriptFailure(client, channel, transcriptResult.error ?? "unknown error");
      return {
        ok: false,
        reason: "transcript_failed",
        message: transcriptResult.error ?? "unknown error",
      };
    }

    const closedAtIso = new Date().toISOString();
    const pendingDeleteAt = new Date(Date.now() + CHANNEL_DELETE_DELAY_MS).toISOString();
    const transcriptUrl = transcriptResult.transcriptUrl ?? transcriptResult.messageUrl ?? null;

    closedInDb = await TicketsRepo.close(channel.id, actingUser.id, {
      transcriptUrl,
      transcriptStoragePath: transcriptResult.storagePath ?? null,
      transcriptMessageCount: transcriptResult.messageCount ?? null,
      transcriptSizeBytes: transcriptResult.sizeBytes ?? null,
      pendingDeleteAt,
    });

    if (!closedInDb) {
      return {
        ok: false,
        reason: "already_closed",
        message: "This ticket was already closed by someone else.",
      };
    }

    if (ticket.application_id) {
      await StaffActionsRepo.record(
        ticket.application_id,
        actingUser.id,
        actingUser.username,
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
              "Closed By": `<@${actingUser.id}>`,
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
      client,
      buildLogEmbed(
        "Application Ticket Closed",
        {
          "Ticket Channel": `#${escapeMarkdownAndLinks(channel.name)}`,
          "Ticket Number": `#${String(ticket.ticket_number).padStart(4, "0")}`,
          "Applicant Discord ID": ticket.applicant_id,
          "Application ID": application?.id ?? "—",
          "Closed By": `<@${actingUser.id}>`,
          "DM Status": dmStatus,
          Transcript: transcriptUrl ?? "—",
          Parts: String(transcriptResult.partCount ?? 1),
        },
        COLORS.declined,
      ),
    );

    const timer = setTimeout(() => {
      pendingDeleteTimers.delete(ticket.id);
      void (async () => {
        try {
          await channel.delete(`Ticket closed by ${actingUser.username} (${actingUser.id})`);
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

    return { ok: true, staffWarnings, dmStatus, transcriptUrl };
  } catch (err) {
    logError("Unhandled error while closing ticket", err, { ticketId: ticket.id, channelId: channel.id, closedInDb });
    if (!closedInDb) {
      await TicketsRepo.cancelClosing(ticket.id).catch((revertErr) =>
        logError("Failed to revert ticket from CLOSING to OPEN after error", revertErr, { ticketId: ticket.id }),
      );
      return {
        ok: false,
        reason: "error",
        message: "Something went wrong closing this ticket. It has been reopened so you can retry.",
      };
    }
    return {
      ok: false,
      reason: "error",
      message: "The ticket was closed in the database, but a follow-up step failed. Check logs for details.",
    };
  }
}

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

  await interaction.editReply({
    content: "Closing ticket and generating transcript…",
    components: [],
    allowedMentions: { parse: [] },
  });

  const application = ticket.application_id
    ? await ApplicationsRepo.getById(ticket.application_id).catch((err) => {
        logError("Failed to load application while closing ticket", err, { ticketId: ticket.id });
        return null;
      })
    : null;

  const result = await executeSingleTicketClose(
    interaction.client,
    guild,
    channel,
    ticket,
    application,
    interaction.user,
  );

  if (!result.ok) {
    if (result.reason === "already_closing" || result.reason === "already_closed") {
      await interaction.editReply({ content: result.message, components: [], allowedMentions: { parse: [] } });
      return;
    }
    if (result.reason === "transcript_failed") {
      await interaction
        .followUp({
          content: `⚠️ Failed to generate or deliver the transcript (${escapeMarkdownAndLinks(result.message)}). The ticket was **not** closed. Please retry.`,
          flags: MessageFlags.Ephemeral,
          allowedMentions: { parse: [] },
        })
        .catch(() => undefined);
      return;
    }
    await interaction
      .followUp({
        content: result.message,
        flags: MessageFlags.Ephemeral,
        allowedMentions: { parse: [] },
      })
      .catch(() => undefined);
    return;
  }

  const countdownSeconds = Math.round(CHANNEL_DELETE_DELAY_MS / 1000);
  const followUpLines = [
    `Ticket closed successfully. This channel will be deleted in ${countdownSeconds} seconds (click **Cancel Close** in the channel to abort).`,
    ...result.staffWarnings,
  ];
  await interaction
    .followUp({ content: followUpLines.join("\n"), flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } })
    .catch(() => undefined);
}

/** Entry point for the /close_all slash command (administrators only). */
export async function handleCloseAllCommand(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!interaction.guild) {
    await interaction.reply({
      content: "This command can only be used inside the server.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
    await interaction.reply({
      content: "Only administrators can bulk-close all tickets.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (isCloseAllRunning) {
    await interaction.reply({
      content: "A bulk close operation is already running. Please wait for it to finish.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const rawScope = interaction.options.getString("scope");
  const scope: CloseAllScope = rawScope === "all" ? "all" : "decided";

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const openTickets = await TicketsRepo.getAllOpen();
  if (openTickets.length === 0) {
    await interaction.editReply({
      content: "There are currently no open application tickets.",
      allowedMentions: { parse: [] },
    });
    return;
  }

  let decidedCount = 0;
  let pendingCount = 0;
  let closingCount = 0;

  for (const ticket of openTickets) {
    if (ticket.status === "CLOSING") {
      closingCount += 1;
      continue;
    }
    const app = ticket.application_id ? await ApplicationsRepo.getById(ticket.application_id).catch(() => null) : null;
    if (app?.status === "PENDING") {
      pendingCount += 1;
    } else {
      decidedCount += 1;
    }
  }

  const targetCount = scope === "all" ? decidedCount + pendingCount : decidedCount;
  if (targetCount === 0) {
    await interaction.editReply({
      content:
        scope === "decided"
          ? `No decided open tickets found (${pendingCount} pending, ${closingCount} currently closing). Re-run with \`scope: ALL open tickets\` if you want to close pending ones too.`
          : `No closable tickets found (${closingCount} currently closing).`,
      allowedMentions: { parse: [] },
    });
    return;
  }

  const scopeLabel =
    scope === "all"
      ? `**ALL open tickets** (${decidedCount} decided + ${pendingCount} pending)`
      : `**Decided tickets only** (${decidedCount} decided; ${pendingCount} pending will stay open)`;

  await interaction.editReply({
    content: [
      `Are you sure you want to close **${targetCount}** ticket(s)?`,
      `• Scope: ${scopeLabel}`,
      closingCount > 0 ? `• Skipping ${closingCount} ticket(s) already in progress` : null,
      "• Each ticket will archive its HTML transcript to the log channel, send a short status DM, and delete its channel after 10 seconds.",
      scope === "all" && pendingCount > 0
        ? "⚠️ Pending applications will stay **PENDING** on the web dashboard for staff review even after their Discord channels close."
        : null,
    ]
      .filter(Boolean)
      .join("\n"),
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(buildCloseAllConfirmId(scope))
          .setLabel(`Confirm Close ${targetCount} Ticket(s)`)
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId(CustomIds.closeAllCancelButton)
          .setLabel("Cancel")
          .setStyle(ButtonStyle.Secondary),
      ),
    ],
    allowedMentions: { parse: [] },
  });
}

export async function handleCloseAllCancelButton(interaction: ButtonInteraction): Promise<void> {
  await interaction.update({ content: "Bulk close cancelled.", components: [], allowedMentions: { parse: [] } });
}

export async function handleCloseAllConfirmButton(
  interaction: ButtonInteraction,
  scope: CloseAllScope,
): Promise<void> {
  const guild = interaction.guild;
  if (!guild) {
    await interaction.reply({
      content: "This action can only be used inside the server.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
    await interaction.reply({
      content: "Only administrators can bulk-close all tickets.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (isCloseAllRunning) {
    await interaction.update({
      content: "A bulk close operation is already running. Please wait for it to finish.",
      components: [],
      allowedMentions: { parse: [] },
    });
    return;
  }

  isCloseAllRunning = true;
  await interaction.update({
    content: "Starting bulk ticket close…",
    components: [],
    allowedMentions: { parse: [] },
  });

  try {
    const openTickets = await TicketsRepo.getAllOpen();
    let closedCount = 0;
    let orphanedCount = 0;
    let skippedCount = 0;
    const failedLines: string[] = [];

    for (let i = 0; i < openTickets.length; i += 1) {
      const ticket = openTickets[i];
      if (ticket.status !== "OPEN") {
        skippedCount += 1;
        continue;
      }

      const app = ticket.application_id
        ? await ApplicationsRepo.getById(ticket.application_id).catch(() => null)
        : null;
      if (scope === "decided" && app?.status === "PENDING") {
        skippedCount += 1;
        continue;
      }

      const ticketLabel = `#${String(ticket.ticket_number).padStart(4, "0")}`;
      await interaction
        .editReply({
          content: `Closing tickets… (${i + 1}/${openTickets.length} processed: ${closedCount} closed, ${orphanedCount} orphaned, ${failedLines.length} failed)`,
          allowedMentions: { parse: [] },
        })
        .catch(() => undefined);

      let fetchedChannel: unknown;
      try {
        fetchedChannel = await guild.channels.fetch(ticket.channel_id);
      } catch (err) {
        if (extractDiscordErrorCode(err) === DISCORD_ERROR_UNKNOWN_CHANNEL) {
          await TicketsRepo.markOrphanedByChannel(
            ticket.channel_id,
            "Channel already deleted before /close_all",
            interaction.user.id,
          ).catch((orphanErr) =>
            logWarn("Failed to mark missing ticket orphaned during /close_all", {
              ticketId: ticket.id,
              error: orphanErr instanceof Error ? orphanErr.message : String(orphanErr),
            }),
          );
          orphanedCount += 1;
          continue;
        }
        failedLines.push(`• ${ticketLabel}: could not fetch channel`);
        continue;
      }

      if (!fetchedChannel || !(fetchedChannel instanceof TextChannel)) {
        await TicketsRepo.markOrphanedByChannel(
          ticket.channel_id,
          "Channel missing or no longer a text channel during /close_all",
          interaction.user.id,
        ).catch(() => undefined);
        orphanedCount += 1;
        continue;
      }

      const res = await executeSingleTicketClose(
        interaction.client,
        guild,
        fetchedChannel,
        ticket,
        app,
        interaction.user,
      );

      if (res.ok) {
        closedCount += 1;
      } else if (res.reason === "already_closing" || res.reason === "already_closed") {
        skippedCount += 1;
      } else {
        failedLines.push(`• ${ticketLabel} (<#${ticket.channel_id}>): ${escapeMarkdownAndLinks(res.message)}`);
      }

      if (i < openTickets.length - 1) {
        await sleep(CLOSE_ALL_PAUSE_MS);
      }
    }

    const summaryLines = [
      "**Bulk ticket close complete**",
      `• Closed & archived: **${closedCount}**`,
      `• Already deleted (marked \`ORPHANED\`): **${orphanedCount}**`,
      `• Skipped: **${skippedCount}**`,
      `• Failed: **${failedLines.length}**`,
    ];
    if (failedLines.length > 0) {
      summaryLines.push("", "**Failures:**", ...failedLines.slice(0, CLOSE_ALL_MAX_ERROR_LINES));
      if (failedLines.length > CLOSE_ALL_MAX_ERROR_LINES) {
        summaryLines.push(`… and ${failedLines.length - CLOSE_ALL_MAX_ERROR_LINES} more (check logs).`);
      }
    }

    await postToLogChannel(
      interaction.client,
      buildLogEmbed(
        "Bulk Ticket Close Completed",
        {
          "Run By": `<@${interaction.user.id}>`,
          Scope: scope === "all" ? "ALL open tickets" : "Decided only",
          Closed: String(closedCount),
          Orphaned: String(orphanedCount),
          Skipped: String(skippedCount),
          Failed: String(failedLines.length),
        },
        COLORS.declined,
      ),
    );

    await interaction.editReply({
      content: summaryLines.join("\n"),
      components: [],
      allowedMentions: { parse: [] },
    });
  } catch (err) {
    logError("Unhandled error during /close_all execution", err, { guildId: guild.id, actorId: interaction.user.id, scope });
    await interaction
      .editReply({
        content: "Bulk close stopped early due to an unexpected error. Check logs and re-run `/close_all` to finish any remaining tickets.",
        components: [],
        allowedMentions: { parse: [] },
      })
      .catch(() => undefined);
  } finally {
    isCloseAllRunning = false;
  }
}
