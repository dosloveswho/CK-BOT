import { ModalBuilder, ModalSubmitInteraction, ButtonInteraction, TextInputBuilder, TextInputStyle, ActionRowBuilder } from "discord.js";
import { ApplicationsRepo } from "../db/applicationsRepo";
import { TicketsRepo } from "../db/ticketsRepo";
import { PermissionHandler } from "../utils/permissions";
import { CustomIds } from "../customIds";
import { isBlankOrWhitespace, parsePositiveInt, sanitizeText } from "../utils/sanitize";
import { buildApplicationSummaryEmbed, buildLogEmbed } from "../utils/embeds";
import { postToLogChannel } from "../utils/logger";
import { ActionRowBuilder as ButtonRow, ButtonBuilder, ButtonStyle } from "discord.js";

// Holds personal-info answers between modal 1 and modal 2, keyed by application ID.
// Not persisted to Supabase until the full submission is complete, matching the
// "combine the information and save the completed application" requirement.
const pendingPersonalInfo = new Map<
  string,
  {
    characterName: string;
    discordUsername: string;
    characterAge: string;
    oocAge: string;
    factionExperience: string;
    agreementMessageId: string | null;
  }
>();

/** True if this applicant has finished step 1 and is partway through the form. Used by /resend. */
export function hasPendingPersonalInfo(applicationId: string): boolean {
  return pendingPersonalInfo.has(applicationId);
}

/** Discards saved step-1 answers, e.g. when a declined application is reopened and must start over. */
export function clearPendingPersonalInfo(applicationId: string): void {
  pendingPersonalInfo.delete(applicationId);
}

/**
 * Points the saved step-1 answers at a newer copy of the agreement message, so
 * its Agree/Decline buttons are the ones cleared when the form is finally
 * submitted (used when /resend posts a fresh copy mid-application).
 */
export function setPendingAgreementMessageId(applicationId: string, messageId: string): void {
  const pending = pendingPersonalInfo.get(applicationId);
  if (pending) pending.agreementMessageId = messageId;
}

/** The "Continue: Step 2 of 2" button row, shared by the step-1 submit reply and /resend. */
export function buildContinueToStep2Row(): ButtonRow<ButtonBuilder> {
  return new ButtonRow<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(CustomIds.continueToStep2Button).setLabel("Continue: Step 2 of 2").setStyle(ButtonStyle.Primary),
  );
}

function buildMembershipInfoModal(): ModalBuilder {
  const modal = new ModalBuilder().setCustomId(CustomIds.membershipInfoModal).setTitle("Faction Membership Application (2/2)");

  modal.addComponents(
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder().setCustomId("applicationReason").setLabel("Why do you want to join?").setStyle(TextInputStyle.Paragraph).setMaxLength(1000).setRequired(true),
    ),
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder().setCustomId("recruiter").setLabel("Who recruited or referred you?").setStyle(TextInputStyle.Short).setMaxLength(200).setRequired(true),
    ),
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder().setCustomId("serverExperience").setLabel("How long have you played on the server?").setStyle(TextInputStyle.Short).setMaxLength(200).setRequired(true),
    ),
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder()
        .setCustomId("characterSuitability")
        .setLabel("What makes your character suitable?")
        .setStyle(TextInputStyle.Paragraph)
        .setMaxLength(1000)
        .setRequired(true),
    ),
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder().setCustomId("signature").setLabel("Signature (Full Character Name)").setStyle(TextInputStyle.Short).setMaxLength(100).setRequired(true),
    ),
  );

  return modal;
}

export async function handlePersonalInfoModal(interaction: ModalSubmitInteraction): Promise<void> {
  const ticket = await TicketsRepo.getByChannelId(interaction.channelId ?? "");
  if (!ticket || !PermissionHandler.isTicketOwner(interaction.user.id, ticket)) {
    await interaction.reply({ content: "Only the applicant who opened this ticket can submit this form.", ephemeral: true });
    return;
  }

  const application = ticket.application_id ? await ApplicationsRepo.getById(ticket.application_id) : null;
  if (!application || !application.agreement_accepted) {
    await interaction.reply({ content: "You must accept the CK Agreement before submitting the application.", ephemeral: true });
    return;
  }
  if (application.status !== "PENDING") {
    await interaction.reply({ content: "This application has already been decided and cannot be modified.", ephemeral: true });
    return;
  }
  if (application.character_name) {
    await interaction.reply({ content: "You have already submitted this application.", ephemeral: true });
    return;
  }

  const characterName = interaction.fields.getTextInputValue("characterName");
  const discordUsername = interaction.fields.getTextInputValue("discordUsername");
  const characterAge = interaction.fields.getTextInputValue("characterAge");
  const oocAge = interaction.fields.getTextInputValue("oocAge");
  const factionExperience = interaction.fields.getTextInputValue("factionExperience");

  const values = [characterName, discordUsername, characterAge, oocAge, factionExperience];
  if (values.some(isBlankOrWhitespace)) {
    await interaction.reply({ content: "All fields are required and cannot be blank or whitespace only.", ephemeral: true });
    return;
  }
  if (parsePositiveInt(characterAge) === null || parsePositiveInt(oocAge) === null) {
    await interaction.reply({ content: "Character Age and Real Age (OOC) must be valid numbers.", ephemeral: true });
    return;
  }

  pendingPersonalInfo.set(application.id, {
    characterName: sanitizeText(characterName, 100),
    discordUsername: sanitizeText(discordUsername, 100),
    characterAge,
    oocAge,
    factionExperience: sanitizeText(factionExperience, 1000),
    // Remembered so we can clear the Agree/Decline buttons on that original
    // message once the full application is actually submitted, instead of
    // clearing them prematurely when Agree is first clicked.
    agreementMessageId: interaction.message?.id ?? null,
  });

  // Discord does not allow a modal submission to directly open a second modal;
  // a message component interaction (a button click) is required to do that.
  // So step 1 ends with a button that opens step 2's modal.
  await interaction.reply({
    content: "Step 1 saved. Click below to continue to step 2 of the application.",
    ephemeral: true,
    components: [buildContinueToStep2Row()],
  });
}

export async function handleContinueToStep2Button(interaction: ButtonInteraction): Promise<void> {
  const ticket = await TicketsRepo.getByChannelId(interaction.channelId ?? "");
  if (!ticket || !PermissionHandler.isTicketOwner(interaction.user.id, ticket)) {
    await interaction.reply({ content: "Only the applicant who opened this ticket can continue this form.", ephemeral: true });
    return;
  }

  const application = ticket.application_id ? await ApplicationsRepo.getById(ticket.application_id) : null;
  if (!application || !pendingPersonalInfo.has(application.id)) {
    await interaction.reply({
      content: "Your step 1 answers were not found (they may have expired). Please restart from Agree and Continue.",
      ephemeral: true,
    });
    return;
  }

  await interaction.showModal(buildMembershipInfoModal());
}

export async function handleMembershipInfoModal(interaction: ModalSubmitInteraction): Promise<void> {
  const ticket = await TicketsRepo.getByChannelId(interaction.channelId ?? "");
  if (!ticket || !PermissionHandler.isTicketOwner(interaction.user.id, ticket)) {
    await interaction.reply({ content: "Only the applicant who opened this ticket can submit this form.", ephemeral: true });
    return;
  }

  const application = ticket.application_id ? await ApplicationsRepo.getById(ticket.application_id) : null;
  if (!application) {
    await interaction.reply({ content: "I couldn't find your application record. Please contact staff.", ephemeral: true });
    return;
  }

  const personalInfo = pendingPersonalInfo.get(application.id);
  if (!personalInfo) {
    await interaction.reply({
      content: "Your session for step 1 expired or was not found. Please click Agree and Continue again to restart the form.",
      ephemeral: true,
    });
    return;
  }

  if (application.status !== "PENDING" || application.character_name) {
    pendingPersonalInfo.delete(application.id);
    await interaction.reply({ content: "This application has already been submitted or decided.", ephemeral: true });
    return;
  }

  const applicationReason = interaction.fields.getTextInputValue("applicationReason");
  const recruiter = interaction.fields.getTextInputValue("recruiter");
  const serverExperience = interaction.fields.getTextInputValue("serverExperience");
  const characterSuitability = interaction.fields.getTextInputValue("characterSuitability");
  const signature = interaction.fields.getTextInputValue("signature");

  const values = [applicationReason, recruiter, serverExperience, characterSuitability, signature];
  if (values.some(isBlankOrWhitespace)) {
    await interaction.reply({ content: "All fields are required and cannot be blank or whitespace only.", ephemeral: true });
    return;
  }

  const expectedSignature = personalInfo.characterName.trim().toLowerCase();
  if (signature.trim().toLowerCase() !== expectedSignature) {
    await interaction.reply({
      content: `Your signature must exactly match the Character Name you provided ("${personalInfo.characterName}").`,
      ephemeral: true,
    });
    return;
  }

  let saved;
  try {
    saved = await ApplicationsRepo.submitFormData(application.id, {
      characterName: personalInfo.characterName,
      discordUsername: personalInfo.discordUsername,
      characterAge: parsePositiveInt(personalInfo.characterAge),
      oocAge: parsePositiveInt(personalInfo.oocAge),
      factionExperience: personalInfo.factionExperience,
      applicationReason: sanitizeText(applicationReason, 1000),
      recruiter: sanitizeText(recruiter, 200),
      serverExperience: sanitizeText(serverExperience, 200),
      characterSuitability: sanitizeText(characterSuitability, 1000),
      signature: sanitizeText(signature, 100),
    });
  } catch {
    await interaction.reply({ content: "Failed to save your application. Please try again or contact staff.", ephemeral: true });
    return;
  } finally {
    pendingPersonalInfo.delete(application.id);
  }

  // Now that the application is actually complete, clear the Agree/Decline
  // buttons from the original CK agreement message.
  if (personalInfo.agreementMessageId) {
    await interaction.channel?.messages
      .fetch(personalInfo.agreementMessageId)
      .then((msg) => msg.edit({ components: [] }))
      .catch(() => undefined);
  }

  await interaction.reply({
    embeds: [buildApplicationSummaryEmbed(saved)],
    components: [
      new ButtonRow<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(CustomIds.approveButton).setLabel("Approve Application").setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(CustomIds.rejectButton).setLabel("Reject Application").setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId(CustomIds.closeButton).setLabel("Close Ticket").setStyle(ButtonStyle.Secondary),
      ),
    ],
  });

  await postToLogChannel(
    interaction.client,
    buildLogEmbed("Application Submitted", {
      Applicant: `<@${interaction.user.id}> (${interaction.user.username})`,
      "Character Name": saved.character_name ?? "—",
      "Application ID": saved.id,
      "Ticket Channel": `<#${ticket.channel_id}>`,
    }),
  );
}
