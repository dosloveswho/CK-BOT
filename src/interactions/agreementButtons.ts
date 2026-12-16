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

  const timestampIso = new Date().toISOString();
  try {
    await ApplicationsRepo.markAgreementAccepted(application.id, config.AGREEMENT_VERSION, timestampIso);
    await AgreementRepo.record(application.id, interaction.user.id, config.AGREEMENT_VERSION, true);
  } catch {
    await interaction.reply({ content: "Failed to record your acceptance. Please try again.", ephemeral: true });
    return;
  }

  // The modal must be shown as the direct response to this interaction. We
  // deliberately do NOT remove the Agree/Decline buttons here: if the
  // applicant cancels/closes the modal instead of submitting it, they need
  // to be able to click Agree again to reopen it. The buttons are only
  // cleared once the application form is actually submitted (see
  // handleMembershipInfoModal), or if they click Decline instead.
  await interaction.showModal(buildPersonalInfoModal());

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
  const ticket = await TicketsRepo.getByChannelId(interaction.channelId);

  if (!ticket) {
    await interaction.reply({ content: "This channel is not a recognized application ticket.", ephemeral: true });
    return;
  }
  if (!PermissionHandler.isTicketOwner(interaction.user.id, ticket)) {
    await interaction.reply({ content: "Only the applicant who opened this ticket can respond to the agreement.", ephemeral: true });
    return;
  }

  const application = ticket.application_id ? await ApplicationsRepo.getById(ticket.application_id) : null;
  if (!application) {
    await interaction.reply({ content: "I couldn't find your application record. Please contact staff.", ephemeral: true });
    return;
  }
  if (application.status !== "PENDING") {
    await interaction.reply({ content: "This application has already been decided.", ephemeral: true });
    return;
  }

  try {
    await ApplicationsRepo.markDeclined(application.id);
    await AgreementRepo.record(application.id, interaction.user.id, config.AGREEMENT_VERSION, false);
  } catch {
    await interaction.reply({ content: "Failed to record your decision. Please try again.", ephemeral: true });
    return;
  }

  await interaction.reply({
    content: "You have declined the CK Agreement. Your application will not proceed. A staff member may still review or close this ticket. If you change your mind, use `/resend` to get the buttons back.",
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
