import { ChatInputCommandInteraction, MessageFlags, TextChannel } from "discord.js";
import { ApplicationsRepo } from "../db/applicationsRepo";
import { DraftsRepo } from "../db/draftsRepo";
import { StaffActionsRepo } from "../db/staffActionsRepo";
import { TicketsRepo } from "../db/ticketsRepo";
import { ApplicationRow } from "../types";
import { buildAgreementMessage, clearStaleAgreementButtons } from "../utils/agreementMessage";
import { buildLogEmbed, COLORS } from "../utils/embeds";
import { logError, logInfo, logWarn, postToLogChannel } from "../utils/logger";
import { PermissionHandler } from "../utils/permissions";
import { buildContinueToStep2Row } from "./applicationModals";
import { findAndUpdateSummaryMessage, safeRespondEphemeral } from "./_shared";

/** Stops /resend from being spammed (each use pings the applicant). Keyed by channel. */
const RESEND_COOLDOWN_MS = 15_000;
const lastResendAt = new Map<string, number>();

function pruneExpiredCooldowns(now: number): void {
  for (const [channelId, timestamp] of lastResendAt) {
    if (now - timestamp >= RESEND_COOLDOWN_MS) {
      lastResendAt.delete(channelId);
    }
  }
}

/** Returns remaining cooldown seconds (>0) if blocked, or 0 after acquiring the cooldown slot. */
function tryAcquireCooldown(channelId: string): number {
  const now = Date.now();
  pruneExpiredCooldowns(now);
  const last = lastResendAt.get(channelId);
  if (last !== undefined && now - last < RESEND_COOLDOWN_MS) {
    return Math.ceil((RESEND_COOLDOWN_MS - (now - last)) / 1000);
  }
  lastResendAt.set(channelId, now);
  return 0;
}

/**
 * /resend — re-posts the CK Agreement buttons in the current OPEN ticket.
 * - Applicants may use /resend on their own OPEN PENDING ticket (when agreement buttons disappeared
 *   or they need a fresh ephemeral Continue Step 2 button).
 * - Reopening a DECLINED application is STAFF-ONLY (`VERIFIED_ROLE_ID` or `STAFF_ROLE_ID_2`).
 * - ORPHANED / APPROVED / REJECTED / CK applications cannot be reopened/resent.
 * - If the linked application record is missing, checks for an existing PENDING app before recreating.
 */
export async function handleResendCommand(interaction: ChatInputCommandInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const guild = interaction.guild;
  const channel = interaction.channel;
  if (!guild || !(channel instanceof TextChannel)) {
    await safeRespondEphemeral(interaction, "This command can only be used inside an application ticket channel.");
    return;
  }

  const ticket = await TicketsRepo.getByChannelId(channel.id);
  if (!ticket) {
    await safeRespondEphemeral(interaction, "This channel is not a recognized application ticket.");
    return;
  }

  const isApplicant = PermissionHandler.isTicketOwner(interaction.user.id, ticket);
  if (!isApplicant) {
    const permCheck = await PermissionHandler.validateStaffAction(guild, interaction.user.id, ticket, {
      requireOpenTicket: false,
    });
    if (!permCheck.allowed) {
      await safeRespondEphemeral(interaction, permCheck.reason);
      return;
    }
  }

  if (ticket.status === "CLOSING") {
    await safeRespondEphemeral(interaction, "This ticket is currently closing.");
    return;
  }
  if (ticket.status !== "OPEN") {
    await safeRespondEphemeral(interaction, "This ticket is no longer open.");
    return;
  }

  let acquiredCooldown = false;
  let completed = false;
  try {
    let application = ticket.application_id ? await ApplicationsRepo.getById(ticket.application_id) : null;
    let recreated = false;

    if (!application) {
      const secondsLeft = tryAcquireCooldown(channel.id);
      if (secondsLeft > 0) {
        await safeRespondEphemeral(interaction, `Please wait ${secondsLeft}s before using \`/resend\` again.`);
        return;
      }
      acquiredCooldown = true;

      // Prevent recreating if the applicant already has another PENDING application record.
      const existingPending = await ApplicationsRepo.findActiveByUser(ticket.applicant_id);
      if (existingPending) {
        await safeRespondEphemeral(
          interaction,
          "This ticket is missing its linked application record, but the applicant already has another pending application. Please ask an administrator to investigate.",
        );
        return;
      }

      let created: ApplicationRow;
      try {
        const applicantUsername = isApplicant
          ? interaction.user.username
          : ((await interaction.client.users.fetch(ticket.applicant_id).catch(() => null))?.username ?? "unknown");
        created = await ApplicationsRepo.create(ticket.applicant_id, applicantUsername);
      } catch (err) {
        logError("Failed to recreate missing application record", err, { channelId: channel.id });
        await safeRespondEphemeral(interaction, "The application record is missing and I couldn't create a new one. Please contact staff.");
        return;
      }

      let linked: boolean;
      try {
        linked = await TicketsRepo.setApplicationId(channel.id, created.id);
      } catch (err) {
        await ApplicationsRepo.markOrphaned(created.id, "Could not link recreated record to its ticket.").catch(() => undefined);
        logError("Failed to link recreated application to ticket", err, { channelId: channel.id, applicationId: created.id });
        await safeRespondEphemeral(interaction, "The application record is missing and I couldn't relink a new one. Please contact staff.");
        return;
      }

      if (!linked) {
        await ApplicationsRepo.markOrphaned(
          created.id,
          "Ticket was already updated concurrently during /resend recreation.",
        ).catch(() => undefined);
        await safeRespondEphemeral(interaction, "This ticket was updated by another action. Please retry `/resend`.");
        return;
      }

      await StaffActionsRepo.record(
        created.id,
        interaction.user.id,
        interaction.user.username,
        "RECREATED",
        "Missing application record recreated via /resend",
        { channel_id: channel.id, ticket_id: ticket.id, by_applicant: isApplicant },
      ).catch((err) =>
        logWarn("Failed to record RECREATED audit entry", {
          applicationId: created.id,
          error: err instanceof Error ? err.message : String(err),
        }),
      );

      application = created;
      recreated = true;

      await postToLogChannel(
        interaction.client,
        buildLogEmbed(
          "Application Record Recreated",
          {
            Applicant: `<@${ticket.applicant_id}>`,
            "Recreated By": `<@${interaction.user.id}>`,
            "New Application ID": created.id,
            "Ticket Channel": `<#${channel.id}>`,
          },
          COLORS.info,
        ),
      );
    }

    if (application.status === "ORPHANED") {
      await safeRespondEphemeral(interaction, "This application was marked ORPHANED and cannot be reopened or resent.");
      return;
    }

    const wasDeclined = application.status === "DECLINED";
    if (application.status !== "PENDING" && !wasDeclined) {
      await safeRespondEphemeral(interaction, "This application has already been decided, so there is nothing to resend.");
      return;
    }

    // Reopening a DECLINED application is strictly staff-only.
    if (wasDeclined && isApplicant) {
      await safeRespondEphemeral(
        interaction,
        "Only a staff member can reopen a declined application. Please ask staff to run `/resend` if you'd like to reconsider.",
      );
      return;
    }

    // Already submitted AND agreement already accepted -> nothing left for the applicant to click.
    if (!wasDeclined && application.character_name && application.agreement_accepted) {
      await safeRespondEphemeral(
        interaction,
        "This application has already been submitted and the CK Agreement is already accepted.",
      );
      return;
    }

    if (!acquiredCooldown) {
      const secondsLeft = tryAcquireCooldown(channel.id);
      if (secondsLeft > 0) {
        await safeRespondEphemeral(interaction, `Please wait ${secondsLeft}s before using \`/resend\` again.`);
        return;
      }
      acquiredCooldown = true;
    }

    const formAlreadySubmitted = Boolean(application.character_name);

    if (wasDeclined) {
      let reopened: boolean;
      try {
        reopened = await ApplicationsRepo.reopenDeclined(application.id, {
          resetAgreement: !formAlreadySubmitted,
          actorId: interaction.user.id,
          actorUsername: interaction.user.username,
        });
      } catch (err) {
        logError("Failed to reopen declined application", err, { applicationId: application.id });
        await safeRespondEphemeral(interaction, "I couldn't reopen the application. Please try again or contact staff.");
        return;
      }

      if (!reopened) {
        await safeRespondEphemeral(interaction, "This application's status just changed. Please try again.");
        return;
      }

      if (!formAlreadySubmitted) {
        await DraftsRepo.deleteDraft(ticket.applicant_id).catch((err) =>
          logWarn("Failed to clear stale draft when reopening declined application", {
            userId: ticket.applicant_id,
            error: err instanceof Error ? err.message : String(err),
          }),
        );
      }

      await postToLogChannel(
        interaction.client,
        buildLogEmbed(
          "Application Reopened After Decline",
          {
            Applicant: `<@${ticket.applicant_id}>`,
            "Reopened By": `<@${interaction.user.id}>`,
            "Application ID": application.id,
            "Ticket Channel": `<#${channel.id}>`,
          },
          COLORS.pending,
        ),
      );

      // Refresh local snapshot after reopen_declined_application RPC.
      const refreshed = await ApplicationsRepo.getById(application.id);
      if (refreshed) {
        application = refreshed;
      }

      if (formAlreadySubmitted) {
        await findAndUpdateSummaryMessage(channel, interaction.client.user.id, application, {
          postIfMissing: true,
        });

        // If the applicant had already accepted the agreement before being declined, staff can review immediately.
        if (application.agreement_accepted) {
          completed = true;
          await safeRespondEphemeral(
            interaction,
            "The declined application has been reopened. The form and agreement were already complete, so staff can review it now.",
          );
          return;
        }
      }
    }

    // Send the fresh agreement prompt first, then disable stale copies so the applicant is never stranded.
    let sent;
    try {
      sent = await channel.send(buildAgreementMessage(ticket.applicant_id, { includeButtons: true }));
    } catch (err) {
      logError("Failed to resend agreement message", err, { channelId: channel.id, applicationId: application.id });
      await safeRespondEphemeral(interaction, "I couldn't post in this channel. Please check my permissions or contact an administrator.");
      return;
    }

    const activeDraft = !formAlreadySubmitted ? await DraftsRepo.getActiveDraft(ticket.applicant_id).catch(() => null) : null;
    if (activeDraft) {
      await DraftsRepo.updateAgreementMessageId(ticket.applicant_id, sent.id).catch(() => undefined);
    }

    await clearStaleAgreementButtons(channel, interaction.client.user.id, sent.id);
    completed = true;

    logInfo("Application agreement buttons resent", {
      userId: interaction.user.id,
      channelId: channel.id,
      applicationId: application.id,
      byApplicant: isApplicant,
      recreated,
      reopened: wasDeclined,
    });

    if (isApplicant && activeDraft && activeDraft.channel_id === channel.id) {
      await interaction.editReply({
        content: "I've posted the agreement buttons again below. Your Step 1 draft is still saved, so you can jump straight to Step 2 here:",
        components: [buildContinueToStep2Row()],
        allowedMentions: { parse: [] },
      });
      return;
    }

    const message = recreated
      ? "This ticket's application record was missing, so I created a fresh one and posted the agreement buttons below."
      : wasDeclined
        ? "The declined application has been reopened and the agreement buttons were posted below for the applicant."
        : "I've posted the agreement buttons again below.";
    await safeRespondEphemeral(interaction, message);
  } finally {
    if (acquiredCooldown && !completed) {
      lastResendAt.delete(channel.id);
    }
  }
}
