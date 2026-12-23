import { MessageFlags, ModalSubmitInteraction } from "discord.js";
import { MODAL_FIELDS, parseRejectModalId } from "../customIds";
import { ApplicationsRepo } from "../db/applicationsRepo";
import { buildLogEmbed, COLORS, formatDiscordTimestamp } from "../utils/embeds";
import { logError, postToLogChannel } from "../utils/logger";
import { escapeMarkdownAndLinks, isBlankOrWhitespace, normalizeInput } from "../utils/sanitize";
import {
  buildApplicationReviewMessage,
  editMessageByIdSafe,
  fetchTargetMemberDetailed,
  isGuildTextSendable,
  loadAuthorizedStaffContext,
  REASON_MAX_LENGTH,
  REASON_MIN_LENGTH,
  safeRespondEphemeral,
  sendMemberDmSafe,
} from "./_shared";

export async function handleRejectModal(interaction: ModalSubmitInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const guild = interaction.guild;
  const channelId = interaction.channelId;
  if (!guild || !channelId) {
    await safeRespondEphemeral(interaction, "This action can only be used inside a server ticket channel.");
    return;
  }

  const parsed = parseRejectModalId(interaction.customId);
  if (!parsed) {
    await safeRespondEphemeral(interaction, "This rejection form is invalid or outdated. Please click **Reject Application** again.");
    return;
  }

  const ctx = await loadAuthorizedStaffContext(guild, interaction.user.id, channelId, {
    expectedApplicationId: parsed.applicationId,
    allowedStatuses: ["PENDING"],
    wrongStatusMessage: (status) => `This application is already ${status}.`,
  });
  if (!ctx.ok) {
    await safeRespondEphemeral(interaction, ctx.reason);
    return;
  }

  const rawReason = interaction.fields.getTextInputValue(MODAL_FIELDS.rejectionReason);
  if (isBlankOrWhitespace(rawReason)) {
    await safeRespondEphemeral(interaction, "A rejection reason is required.");
    return;
  }
  const reason = normalizeInput(rawReason, { maxLength: REASON_MAX_LENGTH, allowNewlines: true });
  if (reason.length < REASON_MIN_LENGTH) {
    await safeRespondEphemeral(interaction, `Please provide a rejection reason of at least ${REASON_MIN_LENGTH} characters.`);
    return;
  }

  const application = ctx.application!;
  let rejected: boolean;
  try {
    rejected = await ApplicationsRepo.reject(application.id, interaction.user.id, interaction.user.username, reason);
  } catch (err) {
    logError("Failed to reject application in database", err, { applicationId: application.id });
    await safeRespondEphemeral(interaction, "Failed to save the rejection. Please try again.");
    return;
  }

  if (!rejected) {
    await safeRespondEphemeral(interaction, "This application was already decided by someone else.");
    return;
  }

  const updated = await ApplicationsRepo.getById(application.id);
  const safeReason = escapeMarkdownAndLinks(reason);
  const notes: string[] = ["Application rejected."];

  if (updated) {
    await editMessageByIdSafe(
      interaction.channel,
      parsed.messageId,
      buildApplicationReviewMessage(updated),
      "Failed to update original application summary message after rejection",
    );
  }

  if (isGuildTextSendable(interaction.channel)) {
    const charLabel = updated?.character_name ? ` (**${escapeMarkdownAndLinks(updated.character_name)}**)` : "";
    await interaction.channel
      .send({
        content: `❌ <@${application.user_id}>${charLabel}'s application has been **REJECTED** by <@${interaction.user.id}>.\n**Reason:** ${safeReason}`,
        allowedMentions: { users: [application.user_id] },
      })
      .catch(() => undefined);
  }

  const targetFetch = await fetchTargetMemberDetailed(guild, application.user_id);
  let dmStatus = "Member Left Server";
  if (targetFetch.status === "not_found") {
    notes.push("ℹ️ Applicant is no longer in this server, so no DM was sent.");
  } else if (targetFetch.status === "error") {
    dmStatus = "Member Fetch Failed";
    notes.push("⚠️ Could not fetch the applicant to send a DM due to a temporary Discord error.");
  } else {
    const dmResult = await sendMemberDmSafe(
      targetFetch.member,
      `Your faction membership application${updated?.character_name ? ` for **${escapeMarkdownAndLinks(updated.character_name)}**` : ""} has been **REJECTED**.\n**Reason:** ${safeReason}`,
    );
    if (dmResult.dmSent) {
      dmStatus = "Sent";
    } else if (dmResult.dmDisabled) {
      dmStatus = "DMs Closed";
      notes.push("⚠️ Could not DM the applicant (DMs are disabled). They can still see the notice in this ticket before closing.");
    } else {
      dmStatus = "Failed";
      notes.push("⚠️ Could not DM the applicant due to a Discord error.");
    }
  }

  await interaction.editReply({ content: notes.join("\n"), allowedMentions: { parse: [] } });

  await postToLogChannel(
    interaction.client,
    buildLogEmbed(
      "Application Rejected",
      {
        Applicant: `<@${application.user_id}>`,
        "Character Name": updated?.character_name ? escapeMarkdownAndLinks(updated.character_name) : "—",
        "Application ID": application.id,
        "Rejected By": `<@${interaction.user.id}>`,
        "Rejected At": formatDiscordTimestamp(updated?.reviewed_at, "f"),
        "DM Status": dmStatus,
        Reason: safeReason,
      },
      COLORS.rejected,
    ),
  );
}
