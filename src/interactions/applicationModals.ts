import { ModalBuilder, ModalSubmitInteraction, ButtonInteraction, TextInputBuilder, TextInputStyle, ActionRowBuilder } from "discord.js";
import { config } from "../config";
import { ApplicationsRepo } from "../db/applicationsRepo";
import { TicketsRepo } from "../db/ticketsRepo";
import { AgreementRepo } from "../db/staffActionsRepo";
import { PermissionHandler } from "../utils/permissions";
import { CustomIds } from "../customIds";
import { isBlankOrWhitespace, parsePositiveInt, sanitizeText } from "../utils/sanitize";
import { buildApplicationSummaryEmbed, buildLogEmbed } from "../utils/embeds";
import { logError, logInfo, postToLogChannel } from "../utils/logger";
import { buildAgreementMessage } from "../utils/agreementMessage";
import { createTicketChannel } from "../utils/createTicketChannel";
import { ActionRowBuilder as ButtonRow, ButtonBuilder, ButtonStyle } from "discord.js";

/**
 * Step 1 of the application form. Shown directly from the Apply Now button
 * (before any ticket exists) as well as from "Agree and Continue" inside an
 * already-open ticket (e.g. after /resend reopens a declined application).
 */
export function buildPersonalInfoModal(): ModalBuilder {
  const modal = new ModalBuilder().setCustomId(CustomIds.personalInfoModal).setTitle("Faction Membership Application");

  modal.addComponents(
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder().setCustomId("characterName").setLabel("Character Name").setStyle(TextInputStyle.Short).setMaxLength(100).setRequired(true),
    ),
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder().setCustomId("discordUsername").setLabel("Discord Username").setStyle(TextInputStyle.Short).setMaxLength(100).setRequired(true),
    ),
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder().setCustomId("characterAge").setLabel("Character Age").setStyle(TextInputStyle.Short).setMaxLength(4).setRequired(true),
    ),
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder().setCustomId("oocAge").setLabel("Real Age (OOC)").setStyle(TextInputStyle.Short).setMaxLength(4).setRequired(true),
    ),
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder()
        .setCustomId("factionExperience")
        .setLabel("Previous Faction/Gang Experience")
        .setStyle(TextInputStyle.Paragraph)
        .setMaxLength(1000)
        .setRequired(true),
    ),
  );

  return modal;
}

// Holds personal-info answers between modal 1 and modal 2, keyed by application ID.
// Not persisted to Supabase until the full submission is complete, matching the
// "combine the information and save the completed application" requirement.
// Used for the existing-ticket flow (e.g. /resend reopening a declined
// application, or re-clicking "Agree and Continue" in-ticket).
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

/**
 * Same purpose as pendingPersonalInfo, but for the brand-new Apply Now flow:
 * step 1 and step 2 are both answered before any ticket/application exists,
 * so there's no application ID yet to key on - the Discord user ID is used
 * instead. Cleared once step 2 is submitted (ticket/application get created
 * at that point) or if the applicant never finishes and starts over.
 */
const pendingNewApplicantInfo = new Map<
  string,
  {
    characterName: string;
    discordUsername: string;
    characterAge: string;
    oocAge: string;
    factionExperience: string;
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
  const existingTicket = await TicketsRepo.getByChannelId(interaction.channelId ?? "");

  // existingTicket is set when this modal was reopened inside an
  // already-created ticket (e.g. /resend, or re-clicking "Agree and
  // Continue"). Otherwise this is the new Apply Now flow: the form is
  // submitted before any ticket exists, so the ticket is created here.
  if (existingTicket) {
    await handlePersonalInfoModalForExistingTicket(interaction, existingTicket);
    return;
  }

  await handlePersonalInfoModalForNewApplicant(interaction);
}

async function handlePersonalInfoModalForExistingTicket(
  interaction: ModalSubmitInteraction,
  ticket: NonNullable<Awaited<ReturnType<typeof TicketsRepo.getByChannelId>>>,
): Promise<void> {
  if (!PermissionHandler.isTicketOwner(interaction.user.id, ticket)) {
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

  const fields = await readPersonalInfoFields(interaction);
  if (!fields) return;

  pendingPersonalInfo.set(application.id, {
    ...fields,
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

/**
 * Apply Now flow: the applicant is filling out step 1 before any ticket
 * exists. No ticket, application row, or anything else is created yet -
 * exactly like step 2 (handled below once both steps are done), this just
 * validates the form and hands back the "Continue: Step 2 of 2" button right
 * here, so the applicant never has to go looking inside a ticket for it.
 */
async function handlePersonalInfoModalForNewApplicant(interaction: ModalSubmitInteraction): Promise<void> {
  const guild = interaction.guild;
  if (!guild) {
    await interaction.reply({ content: "This action can only be used inside a server.", ephemeral: true });
    return;
  }

  const fields = await readPersonalInfoFields(interaction);
  if (!fields) return;

  const userId = interaction.user.id;

  // Re-check for a race: two Apply Now clicks (or a slow double-submit)
  // could both reach here before either has a ticket recorded yet.
  const [existingTicket, existingApplication] = await Promise.all([
    TicketsRepo.findActiveByApplicant(userId),
    ApplicationsRepo.findActiveByUser(userId),
  ]);
  if (existingTicket || existingApplication) {
    const channelMention = existingTicket ? `<#${existingTicket.channel_id}>` : "your existing ticket";
    await interaction.reply({
      content: `You already have an ongoing application in ${channelMention}. Please continue there.`,
      ephemeral: true,
    });
    return;
  }

  pendingNewApplicantInfo.set(userId, fields);

  // Discord does not allow a modal submission to directly open a second
  // modal; a message component interaction (a button click) is required, so
  // step 1 ends with a button that opens step 2's modal - same as the
  // in-ticket flow, just surfaced here instead of waiting for a ticket.
  await interaction.reply({
    content: "Step 1 saved. Click below to continue to step 2 of the application.",
    ephemeral: true,
    components: [buildContinueToStep2Row()],
  });
}

/**
 * Step 2 submission for the brand-new Apply Now flow (no ticket existed when
 * step 1 and step 2 were answered). This is the point where the ticket
 * channel and application record are actually created, the CK Agreement
 * acceptance is auto-recorded (the rules were already shown up front), and
 * the completed application is posted straight into the new ticket for
 * staff - mirroring what used to happen in two separate places (ticket
 * creation after step 1, form submission after step 2).
 */
async function handleMembershipInfoModalForNewApplicant(
  interaction: ModalSubmitInteraction,
  personalInfo: { characterName: string; discordUsername: string; characterAge: string; oocAge: string; factionExperience: string },
): Promise<void> {
  const guild = interaction.guild;
  if (!guild) {
    await interaction.reply({ content: "This action can only be used inside a server.", ephemeral: true });
    return;
  }

  const userId = interaction.user.id;
  const membershipFields = readMembershipInfoFields(interaction);
  if (!membershipFields) return;

  const signatureCheck = checkSignature(membershipFields.signature, personalInfo.characterName);
  if (signatureCheck) {
    await interaction.reply({ content: signatureCheck, ephemeral: true });
    return;
  }

  // Re-check for a race, same reasoning as step 1.
  const [existingTicket, existingApplication] = await Promise.all([
    TicketsRepo.findActiveByApplicant(userId),
    ApplicationsRepo.findActiveByUser(userId),
  ]);
  if (existingTicket || existingApplication) {
    const channelMention = existingTicket ? `<#${existingTicket.channel_id}>` : "your existing ticket";
    await interaction.reply({
      content: `You already have an ongoing application in ${channelMention}. Please continue there.`,
      ephemeral: true,
    });
    return;
  }

  await interaction.deferReply({ ephemeral: true });

  const created = await createTicketChannel(guild, interaction.user);
  if (!created.ok) {
    await interaction.editReply({
      content:
        created.reason === "category_misconfigured"
          ? "The ticket category is not configured correctly. Please contact an administrator."
          : "I couldn't create a ticket channel. Please check my permissions or contact an administrator.",
    });
    return;
  }
  const channel = created.channel;

  let applicationId: string;
  let saved;
  try {
    const application = await ApplicationsRepo.create(userId, interaction.user.username);
    applicationId = application.id;
    await TicketsRepo.create(channel.id, userId, applicationId);

    // The rules were already presented up front (the application-center
    // message/embed), so agreement is recorded automatically here rather
    // than requiring a separate in-ticket click - but the CK Agreement text
    // and an audit trail are still posted into the ticket for the record.
    const timestampIso = new Date().toISOString();
    await ApplicationsRepo.markAgreementAccepted(applicationId, config.AGREEMENT_VERSION, timestampIso);
    await AgreementRepo.record(applicationId, userId, config.AGREEMENT_VERSION, true);

    saved = await ApplicationsRepo.submitFormData(applicationId, {
      characterName: personalInfo.characterName,
      discordUsername: personalInfo.discordUsername,
      characterAge: parsePositiveInt(personalInfo.characterAge),
      oocAge: parsePositiveInt(personalInfo.oocAge),
      factionExperience: personalInfo.factionExperience,
      applicationReason: membershipFields.applicationReason,
      recruiter: membershipFields.recruiter,
      serverExperience: membershipFields.serverExperience,
      characterSuitability: membershipFields.characterSuitability,
      signature: membershipFields.signature,
    });
  } catch (err) {
    logError("Failed to persist application/ticket, rolling back channel", err);
    await channel.delete("Rollback: database insert failed after channel creation").catch(() => undefined);
    await interaction.editReply({
      content: "Something went wrong saving your application. Please try again, or contact staff if this persists.",
    });
    return;
  } finally {
    pendingNewApplicantInfo.delete(userId);
  }

  const agreementMessage = await channel.send(buildAgreementMessage(userId));
  // Already auto-accepted above, so there's nothing left to decide - clear
  // the Agree/Decline buttons immediately instead of leaving them live.
  await agreementMessage.edit({ components: [] }).catch(() => undefined);

  await channel.send({
    embeds: [buildApplicationSummaryEmbed(saved)],
    components: [
      new ButtonRow<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(CustomIds.approveButton).setLabel("Approve Application").setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(CustomIds.rejectButton).setLabel("Reject Application").setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId(CustomIds.closeButton).setLabel("Close Ticket").setStyle(ButtonStyle.Secondary),
      ),
    ],
  });

  await interaction.editReply({ content: `Your application has been submitted: ${channel}` });

  logInfo("Application ticket created from direct signup form", { userId, channelId: channel.id, applicationId });
  await postToLogChannel(
    interaction.client,
    buildLogEmbed("Application Created", {
      Applicant: `<@${userId}> (${interaction.user.username})`,
      "Applicant Discord ID": userId,
      "Ticket Channel": `<#${channel.id}>`,
      "Application ID": applicationId,
    }),
  );
  await postToLogChannel(
    interaction.client,
    buildLogEmbed("Application Submitted", {
      Applicant: `<@${userId}> (${interaction.user.username})`,
      "Character Name": saved.character_name ?? "—",
      "Application ID": applicationId,
      "Ticket Channel": `<#${channel.id}>`,
    }),
  );
}

type PersonalInfoFields = {
  characterName: string;
  discordUsername: string;
  characterAge: string;
  oocAge: string;
  factionExperience: string;
};

/** Reads and validates step-1 fields; replies with the error itself and returns null if invalid. */
async function readPersonalInfoFields(interaction: ModalSubmitInteraction): Promise<PersonalInfoFields | null> {
  const characterName = interaction.fields.getTextInputValue("characterName");
  const discordUsername = interaction.fields.getTextInputValue("discordUsername");
  const characterAge = interaction.fields.getTextInputValue("characterAge");
  const oocAge = interaction.fields.getTextInputValue("oocAge");
  const factionExperience = interaction.fields.getTextInputValue("factionExperience");

  const values = [characterName, discordUsername, characterAge, oocAge, factionExperience];
  if (values.some(isBlankOrWhitespace)) {
    await interaction.reply({ content: "All fields are required and cannot be blank or whitespace only.", ephemeral: true });
    return null;
  }
  if (parsePositiveInt(characterAge) === null || parsePositiveInt(oocAge) === null) {
    await interaction.reply({ content: "Character Age and Real Age (OOC) must be valid numbers.", ephemeral: true });
    return null;
  }

  return {
    characterName: sanitizeText(characterName, 100),
    discordUsername: sanitizeText(discordUsername, 100),
    characterAge,
    oocAge,
    factionExperience: sanitizeText(factionExperience, 1000),
  };
}

type MembershipInfoFields = {
  applicationReason: string;
  recruiter: string;
  serverExperience: string;
  characterSuitability: string;
  signature: string;
};

/** Reads and validates step-2 fields (except the signature-matches-name check); replies with the error itself and returns null if invalid. */
function readMembershipInfoFields(interaction: ModalSubmitInteraction): MembershipInfoFields | null {
  const applicationReason = interaction.fields.getTextInputValue("applicationReason");
  const recruiter = interaction.fields.getTextInputValue("recruiter");
  const serverExperience = interaction.fields.getTextInputValue("serverExperience");
  const characterSuitability = interaction.fields.getTextInputValue("characterSuitability");
  const signature = interaction.fields.getTextInputValue("signature");

  const values = [applicationReason, recruiter, serverExperience, characterSuitability, signature];
  if (values.some(isBlankOrWhitespace)) {
    void interaction.reply({ content: "All fields are required and cannot be blank or whitespace only.", ephemeral: true });
    return null;
  }

  return {
    applicationReason: sanitizeText(applicationReason, 1000),
    recruiter: sanitizeText(recruiter, 200),
    serverExperience: sanitizeText(serverExperience, 200),
    characterSuitability: sanitizeText(characterSuitability, 1000),
    signature: sanitizeText(signature, 100),
  };
}

/** Returns an error message if the signature doesn't match the Character Name from step 1, otherwise null. */
function checkSignature(signature: string, characterName: string): string | null {
  const expectedSignature = characterName.trim().toLowerCase();
  if (signature.trim().toLowerCase() !== expectedSignature) {
    return `Your signature must exactly match the Character Name you provided ("${characterName}").`;
  }
  return null;
}

export async function handleContinueToStep2Button(interaction: ButtonInteraction): Promise<void> {
  const ticket = await TicketsRepo.getByChannelId(interaction.channelId ?? "");

  if (!ticket) {
    // No ticket yet - this is the Apply Now flow, answered before a ticket exists.
    if (!pendingNewApplicantInfo.has(interaction.user.id)) {
      await interaction.reply({
        content: "Your step 1 answers were not found (they may have expired). Please restart from Apply Now.",
        ephemeral: true,
      });
      return;
    }
    await interaction.showModal(buildMembershipInfoModal());
    return;
  }

  if (!PermissionHandler.isTicketOwner(interaction.user.id, ticket)) {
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

  if (!ticket) {
    // No ticket yet - this is the Apply Now flow completing step 2.
    const personalInfo = pendingNewApplicantInfo.get(interaction.user.id);
    if (!personalInfo) {
      await interaction.reply({
        content: "Your session for step 1 expired or was not found. Please use Apply Now again to restart the form.",
        ephemeral: true,
      });
      return;
    }
    await handleMembershipInfoModalForNewApplicant(interaction, personalInfo);
    return;
  }

  if (!PermissionHandler.isTicketOwner(interaction.user.id, ticket)) {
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

  const membershipFields = readMembershipInfoFields(interaction);
  if (!membershipFields) return;

  const signatureError = checkSignature(membershipFields.signature, personalInfo.characterName);
  if (signatureError) {
    await interaction.reply({ content: signatureError, ephemeral: true });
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
      applicationReason: membershipFields.applicationReason,
      recruiter: membershipFields.recruiter,
      serverExperience: membershipFields.serverExperience,
      characterSuitability: membershipFields.characterSuitability,
      signature: membershipFields.signature,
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
