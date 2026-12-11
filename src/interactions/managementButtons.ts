import { ButtonInteraction, ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder } from "discord.js";
import { ApplicationsRepo } from "../db/applicationsRepo";
import { TicketsRepo } from "../db/ticketsRepo";
import { StaffActionsRepo } from "../db/staffActionsRepo";
import { PermissionHandler } from "../utils/permissions";
import { CustomIds } from "../customIds";
import { buildApplicationSummaryEmbed, buildLogEmbed } from "../utils/embeds";
import { logError, postToLogChannel } from "../utils/logger";

export async function handleApproveButton(interaction: ButtonInteraction): Promise<void> {
  const guild = interaction.guild;
  if (!guild) return;

  const ticket = await TicketsRepo.getByChannelId(interaction.channelId);
  const permCheck = await PermissionHandler.validateStaffAction(guild, interaction.user.id, ticket);
  if (!permCheck.allowed) {
    await interaction.reply({ content: permCheck.reason ?? "You are not permitted to do this.", ephemeral: true });
    return;
  }

  const application = ticket!.application_id ? await ApplicationsRepo.getById(ticket!.application_id) : null;
  if (!application) {
    await interaction.reply({ content: "Application record not found.", ephemeral: true });
    return;
  }
  if (application.status !== "PENDING") {
    await interaction.reply({ content: `This application is already ${application.status}.`, ephemeral: true });
    return;
  }

  await interaction.deferUpdate();

  const approved = await ApplicationsRepo.approve(application.id, interaction.user.id, interaction.user.username);
  if (!approved) {
    await interaction.followUp({ content: "This application was already decided by someone else.", ephemeral: true });
    return;
  }

  await StaffActionsRepo.record(application.id, interaction.user.id, interaction.user.username, "APPROVED");

  const updated = await ApplicationsRepo.getById(application.id);
  if (updated) {
    await interaction.editReply({ embeds: [buildApplicationSummaryEmbed(updated)], components: [] });
  }

  try {
    const applicantMember = await guild.members.fetch(application.user_id);
    await applicantMember.send(
      `Your membership application${updated?.character_name ? ` for **${updated.character_name}**` : ""} has been **APPROVED**. Welcome to the faction!`,
    );
  } catch (err) {
    logError("Failed to DM applicant about approval (likely DMs closed)", err);
  }

  await postToLogChannel(
    interaction.client,
    buildLogEmbed(
      "Application Approved",
      {
        Applicant: `<@${application.user_id}>`,
        "Character Name": updated?.character_name ?? "—",
        "Application ID": application.id,
        "Approved By": `<@${interaction.user.id}>`,
      },
      0x43b581,
    ),
  );
}

export async function openRejectModal(interaction: ButtonInteraction): Promise<void> {
  const guild = interaction.guild;
  if (!guild) return;

  const ticket = await TicketsRepo.getByChannelId(interaction.channelId);
  const permCheck = await PermissionHandler.validateStaffAction(guild, interaction.user.id, ticket);
  if (!permCheck.allowed) {
    await interaction.reply({ content: permCheck.reason ?? "You are not permitted to do this.", ephemeral: true });
    return;
  }

  const application = ticket!.application_id ? await ApplicationsRepo.getById(ticket!.application_id) : null;
  if (!application) {
    await interaction.reply({ content: "Application record not found.", ephemeral: true });
    return;
  }
  if (application.status !== "PENDING") {
    await interaction.reply({ content: `This application is already ${application.status}.`, ephemeral: true });
    return;
  }

  const modal = new ModalBuilder().setCustomId(CustomIds.rejectModal).setTitle("Reject Application");
  modal.addComponents(
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder()
        .setCustomId("rejectionReason")
        .setLabel("Rejection Reason")
        .setStyle(TextInputStyle.Paragraph)
        .setMaxLength(500)
        .setRequired(true),
    ),
  );

  await interaction.showModal(modal);
}
