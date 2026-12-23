import { ButtonInteraction, MessageFlags, TextChannel } from "discord.js";
import { config } from "../config";
import { CustomIds } from "../customIds";
import { ApplicationsRepo } from "../db/applicationsRepo";
import { TicketsRepo } from "../db/ticketsRepo";
import { clearStaleAgreementButtons } from "../utils/agreementMessage";
import { buildLogEmbed, COLORS, formatAgreementVersion, formatDiscordTimestamp } from "../utils/embeds";
import { logError, postToLogChannel } from "../utils/logger";
import { PermissionHandler } from "../utils/permissions";
import { escapeMarkdownAndLinks } from "../utils/sanitize";
import { buildPersonalInfoModal } from "./applicationModals";
import {
  disableButtonsOnMessage,
  findAndUpdateSummaryMessage,
  isGuildTextSendable,
  safeRespondEphemeral,
} from "./_shared";

const AGREEMENT_BUTTON_IDS = new Set<string>([CustomIds.agreeButton, CustomIds.declineButton]);

/**
 * Handles "Agree and Continue" inside a ticket channel.
 * - Direct-to-form tickets (character_name already set): atomically records agreement acceptance,
 *   disables Agree/Decline buttons, updates the summary embed, and enables the Approve button.
 * - Legacy/recreated tickets (character_name not yet set): atomically records acceptance (if needed)
 *   and opens Step 1 modal directly (must stay un-deferred for showModal).
 */
export async function handleAgreeButton(interaction: ButtonInteraction): Promise<void> {
  const guild = interaction.guild;
  const channelId = interaction.channelId;
  if (!guild || !channelId) {
    await safeRespondEphemeral(interaction, "This action can only be used inside a server ticket channel.");
    return;
  }

  const ticket = await TicketsRepo.getByChannelId(channelId);
  if (!ticket) {
    await safeRespondEphemeral(interaction, "This channel is not a recognized application ticket.");
    return;
  }
  if (!PermissionHandler.isTicketOwner(interaction.user.id, ticket)) {
    await safeRespondEphemeral(interaction, "Only the applicant who opened this ticket can respond to the agreement.");
    return;
  }
  if (ticket.status !== "OPEN") {
    await safeRespondEphemeral(interaction, "This ticket is no longer open.");
    return;
  }

  const application = ticket.application_id ? await ApplicationsRepo.getById(ticket.application_id) : null;
  if (!application) {
    await safeRespondEphemeral(interaction, "I couldn't find your application record. Please contact staff.");
    return;
  }
  if (application.status !== "PENDING") {
    await safeRespondEphemeral(interaction, "This application has already been decided and cannot be modified.");
    return;
  }

  // New direct-to-form flow: the application form is already submitted; Agree unlocks staff approval.
  if (application.character_name) {
    if (application.agreement_accepted) {
      await safeRespondEphemeral(interaction, "You have already accepted the CK Agreement.");
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const timestampIso = new Date().toISOString();
    let recorded: boolean;
    try {
      recorded = await ApplicationsRepo.recordAgreementDecision(
        application.id,
        interaction.user.id,
        interaction.user.username,
        config.AGREEMENT_VERSION,
        true,
        timestampIso,
      );
    } catch (err) {
      logError("Failed to record CK agreement acceptance", err, {
        applicationId: application.id,
        userId: interaction.user.id,
      });
      await safeRespondEphemeral(interaction, "Failed to record your acceptance. Please try again.");
      return;
    }

    if (!recorded) {
      await safeRespondEphemeral(interaction, "This application was already updated. Please check the latest status.");
      return;
    }

    await disableButtonsOnMessage(interaction.message, AGREEMENT_BUTTON_IDS);
    if (interaction.channel instanceof TextChannel) {
      await clearStaleAgreementButtons(interaction.channel, interaction.client.user.id, interaction.message.id);
    }

    const updated = await ApplicationsRepo.getById(application.id);
    if (updated && isGuildTextSendable(interaction.channel)) {
      await findAndUpdateSummaryMessage(interaction.channel, interaction.client.user.id, updated, {
        postIfMissing: true,
      });
      await interaction.channel
        .send({
          content: `✅ CK Agreement accepted (${formatAgreementVersion(config.AGREEMENT_VERSION)}) by <@${interaction.user.id}> — this application is now ready for staff review.`,
          allowedMentions: { parse: [] },
        })
        .catch(() => undefined);
    }

    await interaction.editReply({
      content: "Thank you for accepting the CK Agreement. Your application is now ready for staff review.",
      allowedMentions: { parse: [] },
    });

    await postToLogChannel(
      interaction.client,
      buildLogEmbed(
        "CK Agreement Accepted",
        {
          Applicant: `<@${interaction.user.id}> (${escapeMarkdownAndLinks(interaction.user.username)})`,
          "Application ID": application.id,
          "Agreement Version": formatAgreementVersion(config.AGREEMENT_VERSION),
          "Accepted At": formatDiscordTimestamp(timestampIso, "f"),
          "Ticket Channel": `<#${ticket.channel_id}>`,
        },
        COLORS.approved,
      ),
    );
    return;
  }

  // Legacy / recreated ticket flow: form has not been submitted yet, so Agree opens Step 1 modal.
  if (application.agreement_accepted) {
    await interaction.showModal(buildPersonalInfoModal());
    return;
  }

  const timestampIso = new Date().toISOString();
  let recorded: boolean;
  try {
    recorded = await ApplicationsRepo.recordAgreementDecision(
      application.id,
      interaction.user.id,
      interaction.user.username,
      config.AGREEMENT_VERSION,
      true,
      timestampIso,
    );
  } catch (err) {
    logError("Failed to record CK agreement acceptance (pre-form flow)", err, {
      applicationId: application.id,
      userId: interaction.user.id,
    });
    await safeRespondEphemeral(interaction, "Failed to record your acceptance. Please try again.");
    return;
  }

  if (!recorded) {
    await safeRespondEphemeral(interaction, "This application was already updated. Please try again.");
    return;
  }

  // Keep Agree/Decline buttons active until Step 2 submits in case the applicant cancels the modal.
  await interaction.showModal(buildPersonalInfoModal());

  await postToLogChannel(
    interaction.client,
    buildLogEmbed(
      "CK Agreement Accepted",
      {
        Applicant: `<@${interaction.user.id}> (${escapeMarkdownAndLinks(interaction.user.username)})`,
        "Application ID": application.id,
        "Agreement Version": formatAgreementVersion(config.AGREEMENT_VERSION),
        "Accepted At": formatDiscordTimestamp(timestampIso, "f"),
        "Ticket Channel": `<#${ticket.channel_id}>`,
      },
      COLORS.approved,
    ),
  );
}

/**
 * Handles "Decline Agreement" inside a ticket channel.
 * Declining marks the application DECLINED atomically, disables Agree/Decline buttons,
 * updates any summary embed (keeping Close Ticket enabled), and informs the ticket that
 * only staff can reopen a declined application via /resend.
 */
export async function handleDeclineButton(interaction: ButtonInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const guild = interaction.guild;
  const channelId = interaction.channelId;
  if (!guild || !channelId) {
    await safeRespondEphemeral(interaction, "This action can only be used inside a server ticket channel.");
    return;
  }

  const ticket = await TicketsRepo.getByChannelId(channelId);
  if (!ticket) {
    await safeRespondEphemeral(interaction, "This channel is not a recognized application ticket.");
    return;
  }
  if (!PermissionHandler.isTicketOwner(interaction.user.id, ticket)) {
    await safeRespondEphemeral(interaction, "Only the applicant who opened this ticket can respond to the agreement.");
    return;
  }
  if (ticket.status !== "OPEN") {
    await safeRespondEphemeral(interaction, "This ticket is no longer open.");
    return;
  }

  const application = ticket.application_id ? await ApplicationsRepo.getById(ticket.application_id) : null;
  if (!application) {
    await safeRespondEphemeral(interaction, "I couldn't find your application record. Please contact staff.");
    return;
  }
  if (application.status !== "PENDING") {
    await safeRespondEphemeral(interaction, "This application has already been decided.");
    return;
  }
  if (application.agreement_accepted) {
    await safeRespondEphemeral(
      interaction,
      "You have already accepted the CK Agreement. Please contact staff if you wish to withdraw your application.",
    );
    return;
  }

  const timestampIso = new Date().toISOString();
  let recorded: boolean;
  try {
    recorded = await ApplicationsRepo.recordAgreementDecision(
      application.id,
      interaction.user.id,
      interaction.user.username,
      config.AGREEMENT_VERSION,
      false,
      timestampIso,
    );
  } catch (err) {
    logError("Failed to record CK agreement decline", err, {
      applicationId: application.id,
      userId: interaction.user.id,
    });
    await safeRespondEphemeral(interaction, "Failed to record your decision. Please try again.");
    return;
  }

  if (!recorded) {
    await safeRespondEphemeral(interaction, "This application has already been decided.");
    return;
  }

  await disableButtonsOnMessage(interaction.message, AGREEMENT_BUTTON_IDS);
  if (interaction.channel instanceof TextChannel) {
    await clearStaleAgreementButtons(interaction.channel, interaction.client.user.id, interaction.message.id);
  }

  const updated = await ApplicationsRepo.getById(application.id);
  if (updated && isGuildTextSendable(interaction.channel)) {
    await findAndUpdateSummaryMessage(interaction.channel, interaction.client.user.id, updated, {
      postIfMissing: false,
    });
    await interaction.channel
      .send({
        content: `🚫 <@${interaction.user.id}> declined the CK Agreement. This application will not proceed unless a staff member reopens it with \`/resend\`.`,
        allowedMentions: { parse: [] },
      })
      .catch(() => undefined);
  }

  await interaction.editReply({
    content:
      "You have declined the CK Agreement. Your application will not proceed. If you change your mind, please ask a staff member to reopen it with `/resend`.",
    allowedMentions: { parse: [] },
  });

  await postToLogChannel(
    interaction.client,
    buildLogEmbed(
      "CK Agreement Declined",
      {
        Applicant: `<@${interaction.user.id}> (${escapeMarkdownAndLinks(interaction.user.username)})`,
        "Application ID": application.id,
        "Agreement Version": formatAgreementVersion(config.AGREEMENT_VERSION),
        "Declined At": formatDiscordTimestamp(timestampIso, "f"),
        "Ticket Channel": `<#${ticket.channel_id}>`,
      },
      COLORS.declined,
    ),
  );
}
