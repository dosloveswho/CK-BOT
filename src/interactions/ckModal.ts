import { MessageFlags, ModalSubmitInteraction } from "discord.js";
import { MODAL_FIELDS, parseCkModalId } from "../customIds";
import { ApplicationsRepo } from "../db/applicationsRepo";
import { mirrorRoleChanges } from "../handlers/mirrorRoleSync";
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

export async function handleCkModal(interaction: ModalSubmitInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const guild = interaction.guild;
  const channelId = interaction.channelId;
  if (!guild || !channelId) {
    await safeRespondEphemeral(interaction, "This action can only be used inside a server ticket channel.");
    return;
  }

  const parsed = parseCkModalId(interaction.customId);
  if (!parsed) {
    await safeRespondEphemeral(interaction, "This CK form is invalid or outdated. Please click **CK Member** again.");
    return;
  }

  const ctx = await loadAuthorizedStaffContext(guild, interaction.user.id, channelId, {
    expectedApplicationId: parsed.applicationId,
    allowedStatuses: ["APPROVED"],
    wrongStatusMessage: (status) => `Only an approved member can be CK'd. This application is currently ${status}.`,
  });
  if (!ctx.ok) {
    await safeRespondEphemeral(interaction, ctx.reason);
    return;
  }

  const rawReason = interaction.fields.getTextInputValue(MODAL_FIELDS.ckReason);
  if (isBlankOrWhitespace(rawReason)) {
    await safeRespondEphemeral(interaction, "A CK reason is required.");
    return;
  }
  const reason = normalizeInput(rawReason, { maxLength: REASON_MAX_LENGTH, allowNewlines: true });
  if (reason.length < REASON_MIN_LENGTH) {
    await safeRespondEphemeral(interaction, `Please provide a CK reason of at least ${REASON_MIN_LENGTH} characters.`);
    return;
  }

  const application = ctx.application!;
  let ckd: boolean;
  try {
    ckd = await ApplicationsRepo.markCk(application.id, interaction.user.id, interaction.user.username, reason);
  } catch (err) {
    logError("Failed to CK application in database", err, { applicationId: application.id });
    await safeRespondEphemeral(interaction, "Failed to save the CK status. Please try again.");
    return;
  }

  if (!ckd) {
    await safeRespondEphemeral(interaction, "This application was already changed by someone else (it may no longer be APPROVED).");
    return;
  }

  const updated = await ApplicationsRepo.getById(application.id);
  const safeReason = escapeMarkdownAndLinks(reason);
  const notes: string[] = ["Member marked as **CK (Character Killed)**."];

  if (updated) {
    await editMessageByIdSafe(
      interaction.channel,
      parsed.messageId,
      buildApplicationReviewMessage(updated),
      "Failed to update original application summary message after CK",
    );
  }

  if (isGuildTextSendable(interaction.channel)) {
    const label = updated?.character_name ? `**${escapeMarkdownAndLinks(updated.character_name)}**` : `<@${application.user_id}>`;
    await interaction.channel
      .send({
        content: `💀 ${label}'s status has been updated to **CK (Character Killed)** by <@${interaction.user.id}>.\n**Reason:** ${safeReason}`,
        allowedMentions: { users: [application.user_id] },
      })
      .catch(() => undefined);
  }

  const targetFetch = await fetchTargetMemberDetailed(guild, application.user_id);
  let roleRemovedStatus = application.assigned_role_id ? "Attempted" : "None Assigned";
  let dmStatus = "Member Left Server";

  if (targetFetch.status === "not_found") {
    if (application.assigned_role_id) {
      roleRemovedStatus = "N/A (Member Left Server)";
    }
    notes.push("ℹ️ Member is no longer in this server; no role removal or DM was needed.");
  } else if (targetFetch.status === "error") {
    roleRemovedStatus = application.assigned_role_id ? "Failed (Member Fetch Error)" : "None Assigned";
    dmStatus = "Member Fetch Failed";
    notes.push(
      application.assigned_role_id
        ? "⚠️ Could not fetch the member to remove their assigned role or send a DM — please check and remove the role manually."
        : "⚠️ Could not fetch the member to send a DM due to a temporary Discord error.",
    );
  } else {
    const member = targetFetch.member;
    if (application.assigned_role_id) {
      try {
        await member.roles.remove(
          application.assigned_role_id,
          `Character Killed (CK) by ${interaction.user.username} (${interaction.user.id})`,
        );
        roleRemovedStatus = `Removed (<@&${application.assigned_role_id}>)`;
        await mirrorRoleChanges(interaction.client, {
          userId: application.user_id,
          remove: [
            {
              roleId: application.assigned_role_id,
              roleName: guild.roles.cache.get(application.assigned_role_id)?.name ?? null,
            },
          ],
          reason: "Member CK",
        });
      } catch (err) {
        roleRemovedStatus = `Failed (<@&${application.assigned_role_id}>)`;
        logError("Failed to remove assigned role from CK'd member (check bot permissions/role hierarchy)", err, {
          applicationId: application.id,
          roleId: application.assigned_role_id,
        });
        notes.push(
          `⚠️ Could not remove assigned role <@&${application.assigned_role_id}> — please remove it manually and check bot role hierarchy.`,
        );
      }
    }

    const dmResult = await sendMemberDmSafe(
      member,
      `Your character${updated?.character_name ? ` **${escapeMarkdownAndLinks(updated.character_name)}**` : ""} has been **CK'd (Character Killed)**.\n**Reason:** ${safeReason}`,
    );
    if (dmResult.dmSent) {
      dmStatus = "Sent";
    } else if (dmResult.dmDisabled) {
      dmStatus = "DMs Closed";
      notes.push("⚠️ Could not DM the member (DMs are disabled). Please notify them in this ticket before closing.");
    } else {
      dmStatus = "Failed";
      notes.push("⚠️ Could not DM the member due to a Discord error.");
    }
  }

  await interaction.editReply({ content: notes.join("\n"), allowedMentions: { parse: [] } });

  await postToLogChannel(
    interaction.client,
    buildLogEmbed(
      "Character Killed (CK)",
      {
        Applicant: `<@${application.user_id}>`,
        "Character Name": updated?.character_name ? escapeMarkdownAndLinks(updated.character_name) : "—",
        "Application ID": application.id,
        "CK'd By": `<@${interaction.user.id}>`,
        "CK'd At": formatDiscordTimestamp(updated?.ck_at, "f"),
        "Role Removed": roleRemovedStatus,
        "DM Status": dmStatus,
        Reason: safeReason,
      },
      COLORS.ck,
    ),
  );
}
