import { ButtonInteraction, ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder } from "discord.js";
import { config } from "../config";
import { ApplicationsRepo } from "../db/applicationsRepo";
import { TicketsRepo } from "../db/ticketsRepo";
import { AgreementRepo } from "../db/staffActionsRepo";
import { PermissionHandler } from "../utils/permissions";
import { CustomIds } from "../customIds";
import { buildLogEmbed } from "../utils/embeds";
import { postToLogChannel } from "../utils/logger";

function buildPersonalInfoModal(): ModalBuilder {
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

export async function handleAgreeButton(interaction: ButtonInteraction): Promise<void> {
  const ticket = await TicketsRepo.getByChannelId(interaction.channelId);

  if (!ticket) {
    await interaction.reply({ content: "This channel is not a recognized application ticket.", ephemeral: true });
    return;
  }
  if (!PermissionHandler.isTicketOwner(interaction.user.id, ticket)) {
    await interaction.reply({ content: "Only the applicant who opened this ticket can respond to the agreement.", ephemeral: true });
    return;
  }
  if (ticket.status !== "OPEN") {
    await interaction.reply({ content: "This ticket is no longer open.", ephemeral: true });
    return;
  }

  const application = ticket.application_id ? await ApplicationsRepo.getById(ticket.application_id) : null;
  if (!application) {
    await interaction.reply({ content: "I couldn't find your application record. Please contact staff.", ephemeral: true });
    return;
  }
  if (application.status !== "PENDING") {
    await interaction.reply({ content: "This application has already been decided and cannot be modified.", ephemeral: true });
    return;
  }
  if (application.agreement_accepted) {
    // Already accepted (e.g. re-click): just reopen the form instead of erroring.
    await interaction.showModal(buildPersonalInfoModal());
    return;
  }

  // The modal must be shown as the direct response to this interaction, with
  // no awaited work in between, or the 3-second interaction token can expire
  // (DiscordAPIError 10062 "Unknown interaction") before we ever respond. So
  // we show it first, using only data already fetched above, and do the DB
  // writes afterward. We deliberately do NOT remove the Agree/Decline
  // buttons here: if the applicant cancels/closes the modal instead of
  // submitting it, they need to be able to click Agree again to reopen it.
  // The buttons are only cleared once the application form is actually
  // submitted (see handleMembershipInfoModal), or if they click Decline
  // instead.
  await interaction.showModal(buildPersonalInfoModal());

  const timestampIso = new Date().toISOString();
  try {
    await ApplicationsRepo.markAgreementAccepted(application.id, config.AGREEMENT_VERSION, timestampIso);
    await AgreementRepo.record(application.id, interaction.user.id, config.AGREEMENT_VERSION, true);
  } catch {
    // The modal is already showing, so we can no longer use reply()/showModal()
    // as the initial ack - a followUp is the only way to surface this error.
    await interaction
      .followUp({ content: "There was a problem recording your acceptance. Please contact staff.", ephemeral: true })
      .catch(() => undefined);
    return;
  }

  await postToLogChannel(
    interaction.client,
    buildLogEmbed("CK Agreement Accepted", {
      Applicant: `<@${interaction.user.id}> (${interaction.user.username})`,
      "Application ID": application.id,
      "Agreement Version": config.AGREEMENT_VERSION,
      "Accepted At": timestampIso,
    }),
  );
}

export async function handleDeclineButton(interaction: ButtonInteraction): Promise<void> {
  // Ack immediately, before any DB round-trips. Without this, several
  // sequential Supabase calls can push us past Discord's 3-second window for
  // the initial response, and the eventual reply() throws DiscordAPIError
  // 10062 "Unknown interaction" because the token has already expired.
  await interaction.deferReply();

  const ticket = await TicketsRepo.getByChannelId(interaction.channelId);

  if (!ticket) {
    await interaction.editReply({ content: "This channel is not a recognized application ticket." });
    return;
  }
  if (!PermissionHandler.isTicketOwner(interaction.user.id, ticket)) {
    await interaction.editReply({ content: "Only the applicant who opened this ticket can respond to the agreement." });
    return;
  }

  const application = ticket.application_id ? await ApplicationsRepo.getById(ticket.application_id) : null;
  if (!application) {
    await interaction.editReply({ content: "I couldn't find your application record. Please contact staff." });
    return;
  }
  if (application.status !== "PENDING") {
    await interaction.editReply({ content: "This application has already been decided." });
    return;
  }

  try {
    await ApplicationsRepo.markDeclined(application.id);
    await AgreementRepo.record(application.id, interaction.user.id, config.AGREEMENT_VERSION, false);
  } catch {
    await interaction.editReply({ content: "Failed to record your decision. Please try again." });
    return;
  }

  await interaction.editReply({
    content: "You have declined the CK Agreement. Your application will not proceed. A staff member may still review or close this ticket.",
  });
  await interaction.message.edit({ components: [] }).catch(() => undefined);

  await postToLogChannel(
    interaction.client,
    buildLogEmbed("CK Agreement Declined", {
      Applicant: `<@${interaction.user.id}> (${interaction.user.username})`,
      "Application ID": application.id,
    }),
  );
}
