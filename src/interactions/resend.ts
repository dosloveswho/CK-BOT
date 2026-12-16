import { ChatInputCommandInteraction, TextChannel } from "discord.js";
import { ApplicationsRepo } from "../db/applicationsRepo";
import { TicketsRepo } from "../db/ticketsRepo";
import { PermissionHandler } from "../utils/permissions";
import { buildAgreementMessage, clearStaleAgreementButtons } from "../utils/agreementMessage";
import { logError, logInfo } from "../utils/logger";
import { buildContinueToStep2Row, hasPendingPersonalInfo, setPendingAgreementMessageId } from "./applicationModals";

/** Stops /resend from being spammed (each use pings the applicant). Keyed by channel. */
const RESEND_COOLDOWN_MS = 15_000;
const lastResendAt = new Map<string, number>();

/**
 * /resend — re-posts the "Agree and Continue" / "Decline" buttons in the
 * current ticket, for when they've gone missing or the applicant backed out
 * of the form. Usable by the ticket's applicant, or by staff on their behalf.
 *
 * If the applicant has already finished step 1 (answers still held in
 * memory), they additionally get a fresh private "Continue: Step 2 of 2"
 * button, since that one lives in an ephemeral message that Discord discards
 * when it's dismissed or the client reloads.
 */
export async function handleResendCommand(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply({ ephemeral: true });

  const guild = interaction.guild;
  const channel = interaction.channel;
  if (!guild || !(channel instanceof TextChannel)) {
    await interaction.editReply({ content: "This command can only be used inside an application ticket channel." });
    return;
  }

  const ticket = await TicketsRepo.getByChannelId(channel.id);
  if (!ticket) {
    await interaction.editReply({ content: "This channel is not a recognized application ticket." });
    return;
  }

  // The applicant may always use this on their own ticket. Anyone else must
  // pass the normal staff checks (verified role, ticket open).
  const isApplicant = PermissionHandler.isTicketOwner(interaction.user.id, ticket);
  if (!isApplicant) {
    const permCheck = await PermissionHandler.validateStaffAction(guild, interaction.user.id, ticket);
    if (!permCheck.allowed) {
      await interaction.editReply({
        content: permCheck.reason ?? "Only the applicant or staff can use this command in this ticket.",
      });
      return;
    }
  }

  if (ticket.status !== "OPEN") {
    await interaction.editReply({ content: "This ticket is no longer open." });
    return;
  }

  const application = ticket.application_id ? await ApplicationsRepo.getById(ticket.application_id) : null;
  if (!application) {
    await interaction.editReply({ content: "I couldn't find the application record. Please contact staff." });
    return;
  }
  if (application.status !== "PENDING") {
    await interaction.editReply({ content: "This application has already been decided, so there is nothing to resend." });
    return;
  }
  if (application.character_name) {
    await interaction.editReply({ content: "This application has already been submitted, so there is no form button to resend." });
    return;
  }

  const now = Date.now();
  const last = lastResendAt.get(channel.id) ?? 0;
  if (now - last < RESEND_COOLDOWN_MS) {
    const secondsLeft = Math.ceil((RESEND_COOLDOWN_MS - (now - last)) / 1000);
    await interaction.editReply({ content: `Please wait ${secondsLeft}s before using /resend again.` });
    return;
  }
  lastResendAt.set(channel.id, now);

  // Send the new copy first, and only then tidy up the old ones, so a failed
  // send can never leave the applicant with no button at all.
  let sent;
  try {
    sent = await channel.send(buildAgreementMessage(ticket.applicant_id));
  } catch (err) {
    lastResendAt.delete(channel.id);
    logError("Failed to resend agreement message", err);
    await interaction.editReply({ content: "I couldn't post in this channel. Please check my permissions or contact an administrator." });
    return;
  }

  const hasStep1Saved = hasPendingPersonalInfo(application.id);
  if (hasStep1Saved) setPendingAgreementMessageId(application.id, sent.id);

  await clearStaleAgreementButtons(channel, interaction.client.user.id, sent.id);

  logInfo("Application button resent", {
    userId: interaction.user.id,
    channelId: channel.id,
    applicationId: application.id,
    byApplicant: isApplicant,
  });

  // Only the applicant can use the step 2 button, so don't offer it to staff.
  if (isApplicant && hasStep1Saved) {
    await interaction.editReply({
      content: "I've posted the buttons again below. Your step 1 answers are still saved, so you can also jump straight to step 2 here:",
      components: [buildContinueToStep2Row()],
    });
    return;
  }

  await interaction.editReply({ content: "I've posted the buttons again below." });
}
