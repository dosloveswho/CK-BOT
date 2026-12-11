import {
  ButtonInteraction,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  RoleSelectMenuBuilder,
  RoleSelectMenuInteraction,
} from "discord.js";
import { ApplicationsRepo } from "../db/applicationsRepo";
import { TicketsRepo } from "../db/ticketsRepo";
import { StaffActionsRepo } from "../db/staffActionsRepo";
import { PermissionHandler } from "../utils/permissions";
import { CustomIds } from "../customIds";
import { buildApplicationSummaryEmbed, buildLogEmbed } from "../utils/embeds";
import { logError, postToLogChannel } from "../utils/logger";

/**
 * Clicking "Approve Application" no longer approves immediately: the staff
 * member first has to pick which role the applicant should receive. The
 * actual approval (DB write, role grant, nickname, DM, log) happens in
 * handleApproveRoleSelect once a role is chosen.
 */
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

  // The original embed/buttons message has to be edited once approval is
  // finalized, but that happens on a *different* interaction (the role
  // select below), so its message ID is threaded through the select menu's
  // custom ID.
  await interaction.reply({
    content: "Select the role to grant this applicant upon approval:",
    ephemeral: true,
    components: [
      new ActionRowBuilder<RoleSelectMenuBuilder>().addComponents(
        new RoleSelectMenuBuilder()
          .setCustomId(`${CustomIds.approveRoleSelect}:${interaction.message.id}`)
          .setPlaceholder("Select a role…")
          .setMinValues(1)
          .setMaxValues(1),
      ),
    ],
  });
}

export async function handleApproveRoleSelect(interaction: RoleSelectMenuInteraction): Promise<void> {
  const guild = interaction.guild;
  if (!guild) return;

  const originalMessageId = interaction.customId.split(":").pop();

  const ticket = await TicketsRepo.getByChannelId(interaction.channelId ?? "");
  const permCheck = await PermissionHandler.validateStaffAction(guild, interaction.user.id, ticket);
  if (!permCheck.allowed) {
    await interaction.update({ content: permCheck.reason ?? "You are not permitted to do this.", components: [] });
    return;
  }

  const application = ticket!.application_id ? await ApplicationsRepo.getById(ticket!.application_id) : null;
  if (!application) {
    await interaction.update({ content: "Application record not found.", components: [] });
    return;
  }
  if (application.status !== "PENDING") {
    await interaction.update({ content: `This application is already ${application.status}.`, components: [] });
    return;
  }

  const roleId = interaction.values[0];
  const role = guild.roles.cache.get(roleId) ?? (await guild.roles.fetch(roleId).catch(() => null));
  if (!role) {
    await interaction.update({ content: "That role could not be found. Please try approving again.", components: [] });
    return;
  }

  await interaction.update({ content: `Approving with role **${role.name}**…`, components: [] });

  const approved = await ApplicationsRepo.approve(application.id, interaction.user.id, interaction.user.username, roleId);
  if (!approved) {
    await interaction.followUp({ content: "This application was already decided by someone else.", ephemeral: true });
    return;
  }

  await StaffActionsRepo.record(application.id, interaction.user.id, interaction.user.username, "APPROVED", `Role: ${role.name}`);

  const updated = await ApplicationsRepo.getById(application.id);

  const notes: string[] = [];

  try {
    const applicantMember = await guild.members.fetch(application.user_id);

    try {
      await applicantMember.roles.add(roleId);
    } catch (err) {
      logError("Failed to assign role to approved applicant (check bot permissions/role hierarchy)", err);
      notes.push(`⚠️ Could not assign the **${role.name}** role — check the bot's permissions and role position.`);
    }

    if (updated?.character_name) {
      try {
        await applicantMember.setNickname(updated.character_name);
      } catch (err) {
        logError("Failed to set nickname to IC name for approved applicant (check bot permissions/role hierarchy)", err);
        notes.push(`⚠️ Could not set their nickname to "${updated.character_name}" — check the bot's permissions and role position.`);
      }
    }

    await applicantMember.send(
      `Your membership application${updated?.character_name ? ` for **${updated.character_name}**` : ""} has been **APPROVED**. Welcome to the faction!`,
    );
  } catch (err) {
    logError("Failed to DM applicant about approval (likely DMs closed)", err);
  }

  if (originalMessageId) {
    await interaction.channel?.messages
      .fetch(originalMessageId)
      .then((msg) =>
        updated
          ? msg.edit({
              embeds: [buildApplicationSummaryEmbed(updated)],
              components: [
                new ActionRowBuilder<ButtonBuilder>().addComponents(
                  new ButtonBuilder().setCustomId(CustomIds.ckButton).setLabel("CK Member").setStyle(ButtonStyle.Danger),
                ),
              ],
            })
          : undefined,
      )
      .catch((err) => logError("Failed to update original application message after approval", err));
  }

  if (notes.length) {
    await interaction.followUp({ content: notes.join("\n"), ephemeral: true }).catch(() => undefined);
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
        "Role Granted": `<@&${roleId}>`,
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

export async function openCkModal(interaction: ButtonInteraction): Promise<void> {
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
  if (application.status !== "APPROVED") {
    await interaction.reply({
      content: `Only an approved member can be CK'd. This application is currently ${application.status}.`,
      ephemeral: true,
    });
    return;
  }

  const modal = new ModalBuilder().setCustomId(CustomIds.ckModal).setTitle("Character Kill (CK)");
  modal.addComponents(
    new ActionRowBuilder<TextInputBuilder>().addComponents(
      new TextInputBuilder()
        .setCustomId("ckReason")
        .setLabel("CK Reason")
        .setStyle(TextInputStyle.Paragraph)
        .setMaxLength(500)
        .setRequired(true),
    ),
  );

  await interaction.showModal(modal);
}
