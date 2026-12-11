import { Client, TextChannel } from "discord.js";
import { createTranscript, ExportReturnType } from "discord-html-transcripts";
import { config } from "../config";
import { ApplicationRow, TicketRow } from "../types";
import { logError, postToLogChannel } from "../utils/logger";
import { buildLogEmbed } from "../utils/embeds";
import { StaffActionsRepo } from "../db/staffActionsRepo";

export interface TranscriptResult {
  success: boolean;
  messageUrl?: string;
  error?: string;
}

/**
 * Generates an HTML transcript of the ticket channel and uploads it, together
 * with a summary embed, to APPLICATION_LOG_CHANNEL_ID. Returns success:false
 * (never throws) so the caller can keep the ticket open and let staff retry
 * instead of silently closing it, per spec section VII.C.
 */
export async function generateAndUploadTranscript(
  client: Client,
  channel: TextChannel,
  ticket: TicketRow,
  application: ApplicationRow | null,
  closedByUserId: string,
): Promise<TranscriptResult> {
  try {
    const staffHistory = application ? await StaffActionsRepo.listForApplication(application.id) : [];
    const staffHistoryText = staffHistory.length
      ? staffHistory.map((a) => `${a.action} by <@${a.staff_id}>${a.reason ? ` — ${a.reason}` : ""} at ${a.created_at}`).join("\n")
      : "No staff actions recorded.";

    const attachment = await createTranscript(channel, {
      limit: -1,
      returnType: ExportReturnType.Attachment,
      filename: `transcript-${channel.name}.html`,
      saveImages: false,
      poweredBy: false,
    });

    const logChannel = await client.channels.fetch(config.APPLICATION_LOG_CHANNEL_ID);
    if (!logChannel || !(logChannel instanceof TextChannel)) {
      return { success: false, error: "Application log channel is not configured correctly." };
    }

    const summaryEmbed = buildLogEmbed(
      "Ticket Closed — Transcript",
      {
        "Channel Name": channel.name,
        "Ticket ID": ticket.id,
        "Applicant Discord ID": ticket.applicant_id,
        "Character Name": application?.character_name ?? "—",
        "Application Status": application?.status ?? "—",
        "Closed By": `<@${closedByUserId}>`,
        "Closed At": new Date().toISOString(),
        "Staff Action History": staffHistoryText.slice(0, 1000),
      },
      0x747f8d,
    );

    const sentMessage = await logChannel.send({ embeds: [summaryEmbed], files: [attachment] });

    return { success: true, messageUrl: sentMessage.url };
  } catch (err) {
    logError("Transcript generation/upload failed", err);
    return { success: false, error: err instanceof Error ? err.message : "Unknown error generating transcript." };
  }
}

export async function notifyTranscriptFailure(client: Client, channel: TextChannel, reason: string): Promise<void> {
  await postToLogChannel(
    client,
    buildLogEmbed(
      "Transcript Delivery FAILED",
      {
        Channel: `<#${channel.id}>`,
        Reason: reason,
      },
      0xed4245,
    ),
  ).catch(() => undefined);
}
