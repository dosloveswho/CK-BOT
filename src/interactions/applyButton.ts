import { ButtonInteraction } from "discord.js";
import { ApplicationsRepo } from "../db/applicationsRepo";
import { TicketsRepo } from "../db/ticketsRepo";
import { buildPersonalInfoModal } from "./applicationModals";
import { logError, logInfo } from "../utils/logger";

// In-memory guard against the same user double-clicking before the first
// click's DB write has landed. The authoritative check is still the DB query
// below; this only closes the race window for near-simultaneous clicks.
const inFlight = new Set<string>();

/**
 * Apply Now opens the application form (step 1) directly as the response to
 * this click, instead of first creating a ticket channel. Step 2 is also
 * answered right here (via the "Continue: Step 2 of 2" button on the step-1
 * reply) before any ticket exists - no need to go looking for a button
 * inside a ticket. The CK Agreement rules are still shown and recorded -
 * they're just surfaced in the ticket channel (and recorded as accepted)
 * once the ticket is created at the end of step 2, instead of gating the
 * form up front. See handlePersonalInfoModal / handleMembershipInfoModal.
 *
 * Discord requires showModal() to be the direct, un-deferred response to the
 * interaction, so the duplicate-application checks below have to happen
 * before we acknowledge the interaction at all.
 */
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

  try {
    const guild = interaction.guild;
    if (!guild) {
      await interaction.reply({ content: "This action can only be used inside a server.", ephemeral: true });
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
      await interaction.reply({
        content: `You already have an ongoing application in ${channelMention}. Please continue there.`,
        ephemeral: true,
      });
      return;
    }

    // Nothing blocking - show the signup form immediately. The ticket channel
    // (and the posted CK Agreement rules/record) are created once step 1 is
    // submitted, in handlePersonalInfoModal.
    await interaction.showModal(buildPersonalInfoModal());
  } finally {
    inFlight.delete(userId);
  }
}
