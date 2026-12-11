import { ModalSubmitInteraction } from "discord.js";
import { ApplicationsRepo } from "../db/applicationsRepo";
import { TicketsRepo } from "../db/ticketsRepo";
import { StaffActionsRepo } from "../db/staffActionsRepo";
import { PermissionHandler } from "../utils/permissions";
import { isBlankOrWhitespace, sanitizeText } from "../utils/sanitize";
import { buildApplicationSummaryEmbed, buildLogEmbed } from "../utils/embeds";
import { logError, postToLogChannel } from "../utils/logger";

export async function handleRejectModal(interaction: ModalSubmitInteraction): Promise<void> {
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
  if (application.status !== "PENDING") {
    await interaction.reply({ content: `This application is already ${application.status}.`, ephemeral: true });
    return;
  }

  const rawReason = interaction.fields.getTextInputValue("rejectionReason");
  if (isBlankOrWhitespace(rawReason)) {
    await interaction.reply({ content: "A rejection reason is required.", ephemeral: true });
    return;
  }
  const reason = sanitizeText(rawReason, 500);

  await interaction.deferReply({ ephemeral: true });

  const rejected = await ApplicationsRepo.reject(application.id, interaction.user.id, reason);
  if (!rejected) {
    await interaction.editReply({ content: "This application was already decided by someone else." });
    return;
  }

  await StaffActionsRepo.record(application.id, interaction.user.id, interaction.user.username, "REJECTED", reason);

  const updated = await ApplicationsRepo.getById(application.id);
  await interaction.editReply({ content: "Application rejected." });

  if (updated) {
    await interaction.message?.edit({ embeds: [buildApplicationSummaryEmbed(updated)], components: [] }).catch(() => undefined);
  }

  try {
    const applicantMember = await guild.members.fetch(application.user_id);
    await applicantMember.send(
      `Your membership application${updated?.character_name ? ` for **${updated.character_name}**` : ""} has been **REJECTED**.\nReason: ${reason}`,
    );
  } catch (err) {
    logError("Failed to DM applicant about rejection (likely DMs closed)", err);
  }

  await postToLogChannel(
    interaction.client,
    buildLogEmbed(
      "Application Rejected",
      {
        Applicant: `<@${application.user_id}>`,
        "Character Name": updated?.character_name ?? "—",
        "Application ID": application.id,
        "Rejected By": `<@${interaction.user.id}>`,
        Reason: reason,
      },
      0xed4245,
    ),
  );
}
