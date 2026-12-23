import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonInteraction,
  ButtonStyle,
  MessageFlags,
  ModalBuilder,
  ModalSubmitInteraction,
  TextChannel,
  TextInputBuilder,
  TextInputStyle,
} from "discord.js";
import { ApplicationsRepo } from "../db/applicationsRepo";
import { DraftsRepo } from "../db/draftsRepo";
import { TicketsRepo } from "../db/ticketsRepo";
import { isUniqueViolation } from "../db/supabaseClient";
import { ApplicationRow, TicketRow } from "../types";
import { CustomIds, MODAL_FIELDS } from "../customIds";
import { buildAgreementMessage, clearStaleAgreementButtons } from "../utils/agreementMessage";
import { createTicketChannel } from "../utils/createTicketChannel";
import { buildLogEmbed, COLORS, formatDiscordTimestamp } from "../utils/embeds";
import { logError, logInfo, logWarn, postToLogChannel } from "../utils/logger";
import { PermissionHandler } from "../utils/permissions";
import {
  escapeMarkdownAndLinks,
  isBlankOrWhitespace,
  normalizeForCompare,
  normalizeInput,
  parseBoundedInt,
  sanitizeText,
  truncateSafe,
} from "../utils/sanitize";
import {
  APPLICATION_REASON_MAX_LENGTH,
  APPLICATION_REASON_MIN_LENGTH,
  buildApplicationReviewMessage,
  CHARACTER_NAME_MAX_LENGTH,
  CHARACTER_NAME_MIN_LENGTH,
  CHARACTER_SUITABILITY_MAX_LENGTH,
  CHARACTER_SUITABILITY_MIN_LENGTH,
  checkNoActiveApplication,
  FACTION_EXPERIENCE_MAX_LENGTH,
  FACTION_EXPERIENCE_MIN_LENGTH,
  formatTicketCreationError,
  IC_AGE_MAX,
  IC_AGE_MIN,
  OOC_AGE_MAX,
  OOC_AGE_MIN,
  RECRUITER_MAX_LENGTH,
  RECRUITER_MIN_LENGTH,
  safeRespondEphemeral,
  SERVER_EXPERIENCE_MAX_LENGTH,
  SERVER_EXPERIENCE_MIN_LENGTH,
} from "./_shared";

// Per-user lock preventing concurrent Step-2 submissions from racing channel creation.
const step2InFlight = new Set<string>();

/**
 * Step 1 of the application form (4 fields; Discord username is captured from interaction.user.username).
 * Character name is capped at 32 characters to match Discord's nickname length limit.
 */
export function buildPersonalInfoModal(): ModalBuilder {
  const modal = new ModalBuilder().setCustomId(CustomIds.personalInfoModal).setTitle("Faction Application (Step 1/2)");

  modal.addComponents(
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder()
        .setCustomId(MODAL_FIELDS.characterName)
        .setLabel("Character Name (max 32 chars)")
        .setStyle(TextInputStyle.Short)
        .setMinLength(CHARACTER_NAME_MIN_LENGTH)
        .setMaxLength(CHARACTER_NAME_MAX_LENGTH)
        .setPlaceholder("e.g. Marcus Vance")
        .setRequired(true),
    ),
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder()
        .setCustomId(MODAL_FIELDS.characterAge)
        .setLabel(`Character Age (IC, ${IC_AGE_MIN}–${IC_AGE_MAX})`)
        .setStyle(TextInputStyle.Short)
        .setMinLength(2)
        .setMaxLength(2)
        .setPlaceholder("e.g. 26")
        .setRequired(true),
    ),
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder()
        .setCustomId(MODAL_FIELDS.oocAge)
        .setLabel(`Real Age (OOC, ${OOC_AGE_MIN}–${OOC_AGE_MAX})`)
        .setStyle(TextInputStyle.Short)
        .setMinLength(2)
        .setMaxLength(2)
        .setPlaceholder("e.g. 21")
        .setRequired(true),
    ),
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder()
        .setCustomId(MODAL_FIELDS.factionExperience)
        .setLabel("Previous Faction/Gang Experience")
        .setStyle(TextInputStyle.Paragraph)
        .setMinLength(FACTION_EXPERIENCE_MIN_LENGTH)
        .setMaxLength(FACTION_EXPERIENCE_MAX_LENGTH)
        .setPlaceholder("Summarize prior RP faction/gang experience (write 'None' if new).")
        .setRequired(true),
    ),
  );

  return modal;
}

/** Shared "Continue: Step 2 of 2" button row used by the Step-1 reply and /resend. */
export function buildContinueToStep2Row(): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(CustomIds.continueToStep2Button)
      .setLabel("Continue: Step 2 of 2")
      .setStyle(ButtonStyle.Primary),
  );
}

function buildMembershipInfoModal(characterName?: string): ModalBuilder {
  const signaturePlaceholder = characterName
    ? truncateSafe(`Type exactly: ${characterName}`, 100, "")
    : "Type your exact Character Name";

  const modal = new ModalBuilder()
    .setCustomId(CustomIds.membershipInfoModal)
    .setTitle("Faction Application (Step 2/2)");

  modal.addComponents(
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder()
        .setCustomId(MODAL_FIELDS.applicationReason)
        .setLabel("Why do you want to join?")
        .setStyle(TextInputStyle.Paragraph)
        .setMinLength(APPLICATION_REASON_MIN_LENGTH)
        .setMaxLength(APPLICATION_REASON_MAX_LENGTH)
        .setPlaceholder("Explain your goals and why this faction fits your character.")
        .setRequired(true),
    ),
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder()
        .setCustomId(MODAL_FIELDS.recruiter)
        .setLabel("Who recruited or referred you?")
        .setStyle(TextInputStyle.Short)
        .setMinLength(RECRUITER_MIN_LENGTH)
        .setMaxLength(RECRUITER_MAX_LENGTH)
        .setPlaceholder("Name of recruiter, or 'None'")
        .setRequired(true),
    ),
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder()
        .setCustomId(MODAL_FIELDS.serverExperience)
        .setLabel("How long have you played on the server?")
        .setStyle(TextInputStyle.Short)
        .setMinLength(SERVER_EXPERIENCE_MIN_LENGTH)
        .setMaxLength(SERVER_EXPERIENCE_MAX_LENGTH)
        .setPlaceholder("e.g. 3 months")
        .setRequired(true),
    ),
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder()
        .setCustomId(MODAL_FIELDS.characterSuitability)
        .setLabel("What makes your character suitable?")
        .setStyle(TextInputStyle.Paragraph)
        .setMinLength(CHARACTER_SUITABILITY_MIN_LENGTH)
        .setMaxLength(CHARACTER_SUITABILITY_MAX_LENGTH)
        .setPlaceholder("Describe your character's traits, skills, and backstory.")
        .setRequired(true),
    ),
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder()
        .setCustomId(MODAL_FIELDS.signature)
        .setLabel("Signature (Match Character Name)")
        .setStyle(TextInputStyle.Short)
        .setMinLength(CHARACTER_NAME_MIN_LENGTH)
        .setMaxLength(CHARACTER_NAME_MAX_LENGTH)
        .setPlaceholder(signaturePlaceholder)
        .setRequired(true),
    ),
  );

  return modal;
}

interface ParsedPersonalInfo {
  characterName: string;
  characterAge: number;
  oocAge: number;
  factionExperience: string;
}

async function readPersonalInfoFields(interaction: ModalSubmitInteraction): Promise<ParsedPersonalInfo | null> {
  const rawName = interaction.fields.getTextInputValue(MODAL_FIELDS.characterName);
  const rawCharAge = interaction.fields.getTextInputValue(MODAL_FIELDS.characterAge);
  const rawOocAge = interaction.fields.getTextInputValue(MODAL_FIELDS.oocAge);
  const rawExp = interaction.fields.getTextInputValue(MODAL_FIELDS.factionExperience);

  if ([rawName, rawCharAge, rawOocAge, rawExp].some(isBlankOrWhitespace)) {
    await safeRespondEphemeral(interaction, "All fields are required and cannot be blank or contain only invisible characters.");
    return null;
  }

  const characterName = normalizeInput(rawName, { maxLength: CHARACTER_NAME_MAX_LENGTH, allowNewlines: false });
  if (characterName.length < CHARACTER_NAME_MIN_LENGTH || characterName.length > CHARACTER_NAME_MAX_LENGTH) {
    await safeRespondEphemeral(
      interaction,
      `Character Name must be between ${CHARACTER_NAME_MIN_LENGTH} and ${CHARACTER_NAME_MAX_LENGTH} characters.`,
    );
    return null;
  }

  const characterAge = parseBoundedInt(rawCharAge, IC_AGE_MIN, IC_AGE_MAX);
  if (characterAge === null) {
    await safeRespondEphemeral(interaction, `Character Age (IC) must be a whole number between ${IC_AGE_MIN} and ${IC_AGE_MAX}.`);
    return null;
  }

  const oocAge = parseBoundedInt(rawOocAge, OOC_AGE_MIN, OOC_AGE_MAX);
  if (oocAge === null) {
    await safeRespondEphemeral(interaction, `Real Age (OOC) must be a whole number between ${OOC_AGE_MIN} and ${OOC_AGE_MAX}.`);
    return null;
  }

  const factionExperience = sanitizeText(rawExp, FACTION_EXPERIENCE_MAX_LENGTH);
  if (factionExperience.length < FACTION_EXPERIENCE_MIN_LENGTH) {
    await safeRespondEphemeral(
      interaction,
      `Previous Faction/Gang Experience must be at least ${FACTION_EXPERIENCE_MIN_LENGTH} characters (write "None" if new).`,
    );
    return null;
  }

  return { characterName, characterAge, oocAge, factionExperience };
}

interface ParsedMembershipInfo {
  applicationReason: string;
  recruiter: string;
  serverExperience: string;
  characterSuitability: string;
  signature: string;
}

async function readMembershipInfoFields(interaction: ModalSubmitInteraction): Promise<ParsedMembershipInfo | null> {
  const rawReason = interaction.fields.getTextInputValue(MODAL_FIELDS.applicationReason);
  const rawRecruiter = interaction.fields.getTextInputValue(MODAL_FIELDS.recruiter);
  const rawServerExp = interaction.fields.getTextInputValue(MODAL_FIELDS.serverExperience);
  const rawSuitability = interaction.fields.getTextInputValue(MODAL_FIELDS.characterSuitability);
  const rawSignature = interaction.fields.getTextInputValue(MODAL_FIELDS.signature);

  if ([rawReason, rawRecruiter, rawServerExp, rawSuitability, rawSignature].some(isBlankOrWhitespace)) {
    await safeRespondEphemeral(interaction, "All fields are required and cannot be blank or contain only invisible characters.");
    return null;
  }

  const applicationReason = sanitizeText(rawReason, APPLICATION_REASON_MAX_LENGTH);
  const recruiter = normalizeInput(rawRecruiter, { maxLength: RECRUITER_MAX_LENGTH, allowNewlines: false });
  const serverExperience = normalizeInput(rawServerExp, { maxLength: SERVER_EXPERIENCE_MAX_LENGTH, allowNewlines: false });
  const characterSuitability = sanitizeText(rawSuitability, CHARACTER_SUITABILITY_MAX_LENGTH);
  const signature = normalizeInput(rawSignature, { maxLength: CHARACTER_NAME_MAX_LENGTH, allowNewlines: false });

  if (applicationReason.length < APPLICATION_REASON_MIN_LENGTH) {
    await safeRespondEphemeral(interaction, `"Why do you want to join?" must be at least ${APPLICATION_REASON_MIN_LENGTH} characters.`);
    return null;
  }
  if (recruiter.length < RECRUITER_MIN_LENGTH) {
    await safeRespondEphemeral(interaction, `"Who recruited or referred you?" must be at least ${RECRUITER_MIN_LENGTH} characters.`);
    return null;
  }
  if (serverExperience.length < SERVER_EXPERIENCE_MIN_LENGTH) {
    await safeRespondEphemeral(interaction, `"Time played on the server" must be at least ${SERVER_EXPERIENCE_MIN_LENGTH} characters.`);
    return null;
  }
  if (characterSuitability.length < CHARACTER_SUITABILITY_MIN_LENGTH) {
    await safeRespondEphemeral(
      interaction,
      `"What makes your character suitable?" must be at least ${CHARACTER_SUITABILITY_MIN_LENGTH} characters.`,
    );
    return null;
  }

  return { applicationReason, recruiter, serverExperience, characterSuitability, signature };
}

function checkSignatureMatches(signature: string, characterName: string): string | null {
  if (normalizeForCompare(signature) !== normalizeForCompare(characterName)) {
    return [
      `Your signature must match the Character Name from Step 1: **${escapeMarkdownAndLinks(characterName)}**.`,
      "Your Step 1 draft is still saved — click **Continue: Step 2 of 2** (or **Apply Now** to resume) and try again.",
    ].join("\n");
  }
  return null;
}

export async function handlePersonalInfoModal(interaction: ModalSubmitInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const guild = interaction.guild;
  const channelId = interaction.channelId;
  if (!guild || !channelId) {
    await safeRespondEphemeral(interaction, "This action can only be used inside a server channel.");
    return;
  }

  const existingTicket = await TicketsRepo.getByChannelId(channelId);
  if (existingTicket) {
    await handlePersonalInfoModalForExistingTicket(interaction, existingTicket);
    return;
  }

  await handlePersonalInfoModalForNewApplicant(interaction, guild);
}

async function handlePersonalInfoModalForExistingTicket(
  interaction: ModalSubmitInteraction,
  ticket: TicketRow,
): Promise<void> {
  if (!PermissionHandler.isTicketOwner(interaction.user.id, ticket)) {
    await safeRespondEphemeral(interaction, "Only the applicant who opened this ticket can submit this form.");
    return;
  }
  if (ticket.status !== "OPEN") {
    await safeRespondEphemeral(interaction, "This ticket is no longer open.");
    return;
  }

  const application = ticket.application_id ? await ApplicationsRepo.getById(ticket.application_id) : null;
  if (!application || !application.agreement_accepted) {
    await safeRespondEphemeral(interaction, "You must accept the CK Agreement before submitting the application.");
    return;
  }
  if (application.status !== "PENDING") {
    await safeRespondEphemeral(interaction, "This application has already been decided and cannot be modified.");
    return;
  }
  if (application.character_name) {
    await safeRespondEphemeral(interaction, "You have already submitted this application.");
    return;
  }

  const fields = await readPersonalInfoFields(interaction);
  if (!fields) return;

  const draft = await DraftsRepo.saveDraft(interaction.user.id, {
    username: interaction.user.username,
    characterName: fields.characterName,
    characterAge: fields.characterAge,
    oocAge: fields.oocAge,
    factionExperience: fields.factionExperience,
    channelId: ticket.channel_id,
    agreementMessageId: interaction.message?.id ?? null,
  });

  await interaction.editReply({
    content: [
      "**Step 1 saved.**",
      `• **Character Name:** ${escapeMarkdownAndLinks(fields.characterName)} *(type this exact name for your signature in Step 2)*`,
      `• **Draft Expires:** ${formatDiscordTimestamp(draft.expires_at, "R")}`,
      "",
      "Click below to continue to Step 2 of the application.",
    ].join("\n"),
    components: [buildContinueToStep2Row()],
    allowedMentions: { parse: [] },
  });
}

async function handlePersonalInfoModalForNewApplicant(
  interaction: ModalSubmitInteraction,
  guild: NonNullable<ModalSubmitInteraction["guild"]>,
): Promise<void> {
  const fields = await readPersonalInfoFields(interaction);
  if (!fields) return;

  const activeCheck = await checkNoActiveApplication(guild, interaction.user.id);
  if (activeCheck.blocked) {
    await safeRespondEphemeral(interaction, activeCheck.message);
    return;
  }

  const draft = await DraftsRepo.saveDraft(interaction.user.id, {
    username: interaction.user.username,
    characterName: fields.characterName,
    characterAge: fields.characterAge,
    oocAge: fields.oocAge,
    factionExperience: fields.factionExperience,
    channelId: null,
    agreementMessageId: null,
  });

  await interaction.editReply({
    content: [
      "**Step 1 saved.**",
      `• **Character Name:** ${escapeMarkdownAndLinks(fields.characterName)} *(type this exact name for your signature in Step 2)*`,
      `• **Draft Expires:** ${formatDiscordTimestamp(draft.expires_at, "R")}`,
      "",
      "Click below to continue to Step 2. (If you dismiss this message, click **Apply Now** again to resume.)",
    ].join("\n"),
    components: [buildContinueToStep2Row()],
    allowedMentions: { parse: [] },
  });
}

/** Shared Step-2 modal opener for both Continue Step 2 and Resume Step 2 (must stay un-deferred for showModal). */
async function openStep2Modal(interaction: ButtonInteraction): Promise<void> {
  const guild = interaction.guild;
  const channelId = interaction.channelId;
  if (!guild || !channelId) {
    await safeRespondEphemeral(interaction, "This action can only be used inside a server channel.");
    return;
  }

  const [ticket, draft] = await Promise.all([
    TicketsRepo.getByChannelId(channelId),
    DraftsRepo.getActiveDraft(interaction.user.id),
  ]);

  if (!ticket) {
    if (!draft) {
      await safeRespondEphemeral(interaction, "Your Step 1 draft was not found or has expired. Click **Apply Now** to start over.");
      return;
    }
    if (draft.channel_id && draft.channel_id !== channelId) {
      await safeRespondEphemeral(
        interaction,
        `Your Step 1 draft is linked to ticket <#${draft.channel_id}>. Please continue inside that channel.`,
      );
      return;
    }
    await interaction.showModal(buildMembershipInfoModal(draft.character_name));
    return;
  }

  if (!PermissionHandler.isTicketOwner(interaction.user.id, ticket)) {
    await safeRespondEphemeral(interaction, "Only the applicant who opened this ticket can continue this form.");
    return;
  }
  if (ticket.status !== "OPEN") {
    await safeRespondEphemeral(interaction, "This ticket is no longer open.");
    return;
  }

  const application = ticket.application_id ? await ApplicationsRepo.getById(ticket.application_id) : null;
  if (!application || application.status !== "PENDING") {
    await safeRespondEphemeral(interaction, "This application is no longer pending and cannot be modified.");
    return;
  }
  if (application.character_name) {
    await safeRespondEphemeral(interaction, "You have already submitted this application.");
    return;
  }
  if (!application.agreement_accepted) {
    await safeRespondEphemeral(interaction, "You must accept the CK Agreement before continuing to Step 2.");
    return;
  }
  if (!draft) {
    await safeRespondEphemeral(
      interaction,
      "Your Step 1 draft was not found or has expired. Please click **Agree and Continue** again to restart Step 1.",
    );
    return;
  }

  await interaction.showModal(buildMembershipInfoModal(draft.character_name));
}

export async function handleContinueToStep2Button(interaction: ButtonInteraction): Promise<void> {
  await openStep2Modal(interaction);
}

export async function handleResumeStep2Button(interaction: ButtonInteraction): Promise<void> {
  await openStep2Modal(interaction);
}

export async function handleMembershipInfoModal(interaction: ModalSubmitInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const guild = interaction.guild;
  const channelId = interaction.channelId;
  if (!guild || !channelId) {
    await safeRespondEphemeral(interaction, "This action can only be used inside a server channel.");
    return;
  }

  const [ticket, draft] = await Promise.all([
    TicketsRepo.getByChannelId(channelId),
    DraftsRepo.getActiveDraft(interaction.user.id),
  ]);

  if (!ticket) {
    await handleMembershipInfoModalForNewApplicant(interaction, guild, draft);
    return;
  }

  await handleMembershipInfoModalForExistingTicket(interaction, ticket, draft);
}

async function handleMembershipInfoModalForNewApplicant(
  interaction: ModalSubmitInteraction,
  guild: NonNullable<ModalSubmitInteraction["guild"]>,
  draft: Awaited<ReturnType<typeof DraftsRepo.getActiveDraft>>,
): Promise<void> {
  const userId = interaction.user.id;

  if (step2InFlight.has(userId)) {
    await safeRespondEphemeral(interaction, "Your application is already being submitted. Please wait a moment.");
    return;
  }

  step2InFlight.add(userId);
  try {
    if (!draft) {
      await safeRespondEphemeral(
        interaction,
        "Your Step 1 draft expired or was not found. Click **Apply Now** to start your application again.",
      );
      return;
    }
    if (draft.channel_id) {
      await safeRespondEphemeral(
        interaction,
        `Your Step 1 draft is linked to ticket <#${draft.channel_id}>. Please complete Step 2 inside that channel.`,
      );
      return;
    }
    if (draft.character_age === null || draft.ooc_age === null) {
      await safeRespondEphemeral(interaction, "Your saved Step 1 draft is incomplete. Please contact staff or wait for it to expire.");
      return;
    }

    const membershipFields = await readMembershipInfoFields(interaction);
    if (!membershipFields) return;

    const signatureError = checkSignatureMatches(membershipFields.signature, draft.character_name);
    if (signatureError) {
      await safeRespondEphemeral(interaction, signatureError);
      return;
    }

    const activeCheck = await checkNoActiveApplication(guild, userId);
    if (activeCheck.blocked) {
      await safeRespondEphemeral(interaction, activeCheck.message);
      return;
    }

    let ticketNumber: number;
    try {
      ticketNumber = await TicketsRepo.allocateTicketNumber();
    } catch (err) {
      logError("Failed to allocate sequential ticket number", err, { userId });
      await safeRespondEphemeral(interaction, "Something went wrong preparing your ticket. Your Step 1 draft is still saved — please try again.");
      return;
    }

    const created = await createTicketChannel(guild, interaction.user, ticketNumber);
    if (!created.ok) {
      await safeRespondEphemeral(interaction, formatTicketCreationError(created.reason));
      return;
    }
    const channel = created.channel;

    let application: ApplicationRow;
    try {
      const persisted = await ApplicationsRepo.createWithTicket({
        userId,
        username: interaction.user.username,
        channelId: channel.id,
        ticketNumber,
        characterName: draft.character_name,
        characterAge: draft.character_age,
        oocAge: draft.ooc_age,
        factionExperience: draft.faction_experience,
        applicationReason: membershipFields.applicationReason,
        recruiter: membershipFields.recruiter,
        serverExperience: membershipFields.serverExperience,
        characterSuitability: membershipFields.characterSuitability,
        signature: membershipFields.signature,
        agreementVersion: null,
        agreementAccepted: false,
      });
      application = persisted.application;
    } catch (err) {
      logError("Failed to persist application/ticket atomically; rolling back Discord channel", err, {
        userId,
        channelId: channel.id,
        ticketNumber,
      });
      await channel
        .delete("Rollback: database insert failed after channel creation")
        .catch((delErr) => logError("Failed to delete ticket channel during DB rollback", delErr, { channelId: channel.id }));

      if (isUniqueViolation(err)) {
        await safeRespondEphemeral(interaction, "You already have an active application or open ticket. Please continue there.");
      } else {
        await safeRespondEphemeral(
          interaction,
          "Something went wrong saving your application. Your Step 1 draft is still saved — please try again in a moment.",
        );
      }
      return;
    }

    // Post the explicit in-ticket CK Agreement (live buttons!) AND the summary embed
    // with Approve disabled until agreement_accepted becomes true.
    try {
      await channel.send(buildAgreementMessage(userId, { includeButtons: true }));
      await channel.send(buildApplicationReviewMessage(application));
    } catch (err) {
      logError("Failed to post initial agreement/summary messages in new ticket; rolling back", err, {
        userId,
        channelId: channel.id,
        applicationId: application.id,
      });
      // Mark orphaned BEFORE deleting channel so the channelDelete listener does not double-alert.
      await TicketsRepo.markOrphanedByChannel(
        channel.id,
        "Failed to post initial ticket messages during creation.",
        "system:rollback",
      ).catch((dbErr) => logError("Failed to mark rolled-back ticket orphaned", dbErr, { channelId: channel.id }));

      await channel
        .delete("Rollback: failed to post initial ticket messages")
        .catch((delErr) => logError("Failed to delete ticket channel during message rollback", delErr, { channelId: channel.id }));

      // createWithTicket deleted the draft inside its transaction; restore it best-effort so Step 1 isn't lost.
      await DraftsRepo.saveDraft(userId, {
        username: interaction.user.username,
        characterName: draft.character_name,
        characterAge: draft.character_age,
        oocAge: draft.ooc_age,
        factionExperience: draft.faction_experience,
        channelId: null,
        agreementMessageId: null,
      }).catch((draftErr) => logWarn("Failed to restore draft after post-create send rollback", { userId, error: String(draftErr) }));

      await safeRespondEphemeral(
        interaction,
        "I created your ticket channel but couldn't post your application messages. Your Step 1 draft has been preserved — please try again or contact staff.",
      );
      return;
    }

    await interaction.editReply({
      content: [
        `Your application has been created in ${channel}.`,
        "**Next step (required):** Open your ticket and click **Agree and Continue** on the CK Agreement to finalize submission. Staff cannot approve your application until you accept it.",
      ].join("\n"),
      allowedMentions: { parse: [] },
    });

    logInfo("Application ticket created awaiting explicit CK agreement", {
      userId,
      channelId: channel.id,
      applicationId: application.id,
      ticketNumber,
    });

    await postToLogChannel(
      interaction.client,
      buildLogEmbed(
        "Application Submitted (Agreement Pending)",
        {
          Applicant: `<@${userId}> (${escapeMarkdownAndLinks(interaction.user.username)})`,
          "Character Name": escapeMarkdownAndLinks(application.character_name ?? "—"),
          "Ticket Number": `#${String(ticketNumber).padStart(4, "0")}`,
          "Ticket Channel": `<#${channel.id}>`,
          "Application ID": application.id,
          Status: "Awaiting CK Agreement",
        },
        COLORS.pending,
      ),
    );
  } finally {
    step2InFlight.delete(userId);
  }
}

async function handleMembershipInfoModalForExistingTicket(
  interaction: ModalSubmitInteraction,
  ticket: TicketRow,
  draft: Awaited<ReturnType<typeof DraftsRepo.getActiveDraft>>,
): Promise<void> {
  if (!PermissionHandler.isTicketOwner(interaction.user.id, ticket)) {
    await safeRespondEphemeral(interaction, "Only the applicant who opened this ticket can submit this form.");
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
  if (application.status !== "PENDING" || application.character_name) {
    await safeRespondEphemeral(interaction, "This application has already been submitted or decided.");
    return;
  }
  if (!application.agreement_accepted) {
    await safeRespondEphemeral(interaction, "You must accept the CK Agreement before submitting your application.");
    return;
  }
  if (!draft || draft.character_age === null || draft.ooc_age === null) {
    await safeRespondEphemeral(
      interaction,
      "Your Step 1 draft expired or was not found. Please click **Agree and Continue** again to restart.",
    );
    return;
  }

  const membershipFields = await readMembershipInfoFields(interaction);
  if (!membershipFields) return;

  const signatureError = checkSignatureMatches(membershipFields.signature, draft.character_name);
  if (signatureError) {
    await safeRespondEphemeral(interaction, signatureError);
    return;
  }

  let saved: ApplicationRow | null;
  try {
    saved = await ApplicationsRepo.submitFormData(application.id, {
      characterName: draft.character_name,
      discordUsername: interaction.user.username,
      characterAge: draft.character_age,
      oocAge: draft.ooc_age,
      factionExperience: draft.faction_experience,
      applicationReason: membershipFields.applicationReason,
      recruiter: membershipFields.recruiter,
      serverExperience: membershipFields.serverExperience,
      characterSuitability: membershipFields.characterSuitability,
      signature: membershipFields.signature,
    });
  } catch (err) {
    logError("Failed to save submitted application in existing ticket", err, {
      userId: interaction.user.id,
      applicationId: application.id,
    });
    // Preserve draft so the applicant can retry without losing Step 1.
    await safeRespondEphemeral(interaction, "Failed to save your application. Your Step 1 draft is still saved — please try again.");
    return;
  }

  if (!saved) {
    await safeRespondEphemeral(interaction, "This application has already been submitted or changed. Please contact staff.");
    return;
  }

  // Delete draft ONLY after DB persistence succeeds.
  await DraftsRepo.deleteDraft(interaction.user.id).catch((err) =>
    logWarn("Failed to clear Step-1 draft after submission", {
      userId: interaction.user.id,
      error: err instanceof Error ? err.message : String(err),
    }),
  );

  const channel = interaction.channel;
  if (channel instanceof TextChannel) {
    // Disable stale Agree/Decline buttons in place (regardless of whether agreement_message_id was present).
    await clearStaleAgreementButtons(channel, interaction.client.user.id, "");
    try {
      await channel.send(buildApplicationReviewMessage(saved));
    } catch (err) {
      logError("Failed to post application summary embed in ticket", err, {
        channelId: channel.id,
        applicationId: saved.id,
      });
    }
  }

  await interaction.editReply({
    content: "Your application has been submitted and posted for staff review.",
    allowedMentions: { parse: [] },
  });

  await postToLogChannel(
    interaction.client,
    buildLogEmbed(
      "Application Submitted",
      {
        Applicant: `<@${interaction.user.id}> (${escapeMarkdownAndLinks(interaction.user.username)})`,
        "Character Name": escapeMarkdownAndLinks(saved.character_name ?? "—"),
        "Application ID": saved.id,
        "Ticket Channel": `<#${ticket.channel_id}>`,
      },
      COLORS.pending,
    ),
  );
}
