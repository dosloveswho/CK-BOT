import { ModalSubmitInteraction } from "discord.js";
import { ApplicationsRepo } from "../db/applicationsRepo";
import { TicketsRepo } from "../db/ticketsRepo";
import { StaffActionsRepo } from "../db/staffActionsRepo";
import { PermissionHandler } from "../utils/permissions";
import { isBlankOrWhitespace, sanitizeText } from "../utils/sanitize";
import { buildApplicationSummaryEmbed, buildLogEmbed } from "../utils/embeds";
import { logError, postToLogChannel } from "../utils/logger";

export async function handleCkModal(interaction: ModalSubmitInteraction): Promise<void> {
  const guild = interaction.guild;
  if (!guild) return;

  const ticket = await TicketsRepo.getByChannelId(interaction.channelId ?? "");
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

  const rawReason = interaction.fields.getTextInputValue("ckReason");
  if (isBlankOrWhitespace(rawReason)) {
    await interaction.reply({ content: "A CK reason is required.", ephemeral: true });
    return;
  }
  const reason = sanitizeText(rawReason, 500);

  await interaction.deferReply({ ephemeral: true });

  const ckd = await ApplicationsRepo.markCk(application.id, interaction.user.id, reason);
  if (!ckd) {
    await interaction.editReply({ content: "This application was already changed by someone else (it may no longer be APPROVED)." });
    return;
  }

  await StaffActionsRepo.record(application.id, interaction.user.id, interaction.user.username, "CK", reason);

  const updated = await ApplicationsRepo.getById(application.id);
  await interaction.editReply({ content: "Member CK'd." });

  if (updated) {
    await interaction.message?.edit({ embeds: [buildApplicationSummaryEmbed(updated)], components: [] }).catch(() => undefined);
  }

  // Let everyone in the ticket channel see the status change, not just the staff member who clicked.
  if (interaction.channel?.isTextBased() && !interaction.channel.isDMBased() && "send" in interaction.channel) {
    await interaction.channel
      .send({
        content: `${updated?.character_name ? `**${updated.character_name}**` : `<@${application.user_id}>`}'s status has been updated to **CK** (Character Killed) by <@${interaction.user.id}>.\nReason: ${reason}`,
      })
      .catch(() => undefined);
  }

  try {
    const applicantMember = await guild.members.fetch(application.user_id);

    if (application.assigned_role_id) {
      try {
        await applicantMember.roles.remove(application.assigned_role_id);
      } catch (err) {
        logError("Failed to remove assigned role from CK'd member (check bot permissions/role hierarchy)", err);
      }
    }

    await applicantMember.send(
      `Your character${updated?.character_name ? ` **${updated.character_name}**` : ""} has been **CK'd (Character Killed)**.\nReason: ${reason}`,
    );
  } catch (err) {
    logError("Failed to DM applicant about CK (likely DMs closed)", err);
  }

  await postToLogChannel(
    interaction.client,
    buildLogEmbed(
      "Character Killed (CK)",
      {
        Applicant: `<@${application.user_id}>`,
        "Character Name": updated?.character_name ?? "—",
        "Application ID": application.id,
        "CK'd By": `<@${interaction.user.id}>`,
        "Role Removed": application.assigned_role_id ? `<@&${application.assigned_role_id}>` : "—",
        Reason: reason,
      },
      0x992d22,
    ),
  );
}
