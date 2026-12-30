import {
  ActionRowBuilder,
  ButtonInteraction,
  MessageFlags,
  RoleSelectMenuBuilder,
  RoleSelectMenuInteraction,
} from "discord.js";
import { config } from "../config";
import {
  buildApproveRoleSelectId,
  buildCkModalId,
  buildRejectModalId,
  MODAL_FIELDS,
  parseApproveRoleSelectId,
} from "../customIds";
import { ApplicationsRepo } from "../db/applicationsRepo";
import { mirrorRoleChanges } from "../handlers/mirrorRoleSync";
import { buildLogEmbed, COLORS, formatDiscordTimestamp } from "../utils/embeds";
import { logError, postToLogChannel } from "../utils/logger";
import { validateApprovalRole } from "../utils/permissions";
import { escapeMarkdownAndLinks, truncateSafe } from "../utils/sanitize";
import {
  buildApplicationReviewMessage,
  buildReasonModal,
  CHARACTER_NAME_MAX_LENGTH,
  editMessageByIdSafe,
  fetchTargetMemberDetailed,
  isGuildTextSendable,
  loadAuthorizedStaffContext,
  safeRespondEphemeral,
  sendMemberDmSafe,
} from "./_shared";

/**
 * Step 1 of approval: validates staff authorization, PENDING state, explicit
 * CK Agreement acceptance, and role allowlist config, then prompts staff to
 * choose an allowlisted faction role.
 */
export async function handleApproveButton(interaction: ButtonInteraction): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const guild = interaction.guild;
  const channelId = interaction.channelId;
  if (!guild || !channelId) {
    await safeRespondEphemeral(interaction, "This action can only be used inside a server ticket channel.");
    return;
  }

  const ctx = await loadAuthorizedStaffContext(guild, interaction.user.id, channelId, {
    allowedStatuses: ["PENDING"],
    wrongStatusMessage: (status) => `This application is already ${status}.`,
  });
  if (!ctx.ok) {
    await safeRespondEphemeral(interaction, ctx.reason);
    return;
  }

  const application = ctx.application!;
  if (!application.agreement_accepted) {
    await safeRespondEphemeral(
      interaction,
      "This applicant has not accepted the CK Agreement yet. They must click **Agree and Continue** before this application can be approved.",
    );
    return;
  }

  if (config.APPROVED_ROLE_IDS.length === 0) {
    await safeRespondEphemeral(
      interaction,
      "Approval roles are not configured. An administrator must set `APPROVED_ROLE_IDS` before applications can be approved.",
    );
    return;
  }

  await interaction.editReply({
    content: "Select the allowlisted faction role to grant this applicant upon approval:",
    components: [
      new ActionRowBuilder<RoleSelectMenuBuilder>().addComponents(
        new RoleSelectMenuBuilder()
          .setCustomId(buildApproveRoleSelectId(application.id, interaction.message.id))
          .setPlaceholder("Select an approved faction role…")
          .setMinValues(1)
          .setMaxValues(1),
      ),
    ],
    allowedMentions: { parse: [] },
  });
}

/**
 * Step 2 of approval: re-validates staff auth, bound application/message IDs,
 * CK Agreement acceptance, role allowlist/hierarchy, and applicant presence in
 * the guild *before* atomically committing APPROVED to Supabase.
 */
export async function handleApproveRoleSelect(interaction: RoleSelectMenuInteraction): Promise<void> {
  await interaction.deferUpdate();

  const guild = interaction.guild;
  const channelId = interaction.channelId;
  if (!guild || !channelId) {
    await interaction.followUp({
      content: "This action can only be used inside a server ticket channel.",
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });
    return;
  }

  const parsed = parseApproveRoleSelectId(interaction.customId);
  if (!parsed) {
    await interaction.editReply({
      content: "This approval menu is invalid or outdated. Please click **Approve Application** again.",
      components: [],
      allowedMentions: { parse: [] },
    });
    return;
  }

  const ctx = await loadAuthorizedStaffContext(guild, interaction.user.id, channelId, {
    expectedApplicationId: parsed.applicationId,
    allowedStatuses: ["PENDING"],
    wrongStatusMessage: (status) => `This application is already ${status}.`,
  });
  if (!ctx.ok) {
    await interaction.editReply({ content: ctx.reason, components: [], allowedMentions: { parse: [] } });
    return;
  }

  const application = ctx.application!;
  if (!application.agreement_accepted) {
    await interaction.editReply({
      content: "This applicant has not accepted the CK Agreement yet. They must accept it before approval.",
      components: [],
      allowedMentions: { parse: [] },
    });
    return;
  }

  const roleId = interaction.values[0];
  let botMember;
  try {
    botMember = await guild.members.fetchMe();
  } catch (err) {
    logError("Failed to fetch bot member during approval role validation", err, { guildId: guild.id });
    await interaction.editReply({
      content: "Could not verify my own server permissions right now. Please try again.",
      components: [],
      allowedMentions: { parse: [] },
    });
    return;
  }

  const roleCheck = await validateApprovalRole(guild, ctx.member, botMember, roleId, config.APPROVED_ROLE_IDS);
  if (!roleCheck.allowed) {
    await interaction.editReply({
      content: roleCheck.reason,
      components: [],
      allowedMentions: { parse: [] },
    });
    return;
  }

  // Verify the applicant is still in the server BEFORE committing APPROVED to Supabase.
  const targetFetch = await fetchTargetMemberDetailed(guild, application.user_id);
  if (targetFetch.status === "not_found") {
    await interaction.editReply({
      content: "The applicant is no longer in this server, so their application cannot be approved. Consider rejecting or closing this ticket.",
      components: [],
      allowedMentions: { parse: [] },
    });
    return;
  }
  if (targetFetch.status === "error") {
    await interaction.editReply({
      content: "Could not verify the applicant's server membership due to a temporary Discord error. Please try again.",
      components: [],
      allowedMentions: { parse: [] },
    });
    return;
  }

  const applicantMember = targetFetch.member;
  const role = roleCheck.role;
  const safeRoleName = escapeMarkdownAndLinks(role.name);

  let approved: boolean;
  try {
    approved = await ApplicationsRepo.approve(
      application.id,
      interaction.user.id,
      interaction.user.username,
      role.id,
      role.name,
    );
  } catch (err) {
    logError("Failed to approve application in database", err, { applicationId: application.id, roleId: role.id });
    await interaction.editReply({
      content: "Failed to save the approval in the database. No role or nickname was changed — please try again.",
      components: [],
      allowedMentions: { parse: [] },
    });
    return;
  }

  if (!approved) {
    await interaction.editReply({
      content: "This application was already decided or its agreement status changed. Please check the latest message.",
      components: [],
      allowedMentions: { parse: [] },
    });
    return;
  }

  await interaction.editReply({
    content: `Approved with role **${safeRoleName}**. Applying role, nickname, and notifications…`,
    components: [],
    allowedMentions: { parse: [] },
  });

  const updated = await ApplicationsRepo.getById(application.id);
  const notes: string[] = [];

  try {
    await applicantMember.roles.add(role.id, `Application approved by ${interaction.user.username} (${interaction.user.id})`);
    await mirrorRoleChanges(interaction.client, {
      userId: application.user_id,
      add: [{ roleId: role.id, roleName: role.name }],
      reason: "Application approved",
    });
  } catch (err) {
    logError("Failed to assign approved role (check bot permissions/role hierarchy)", err, {
      applicationId: application.id,
      roleId: role.id,
    });
    notes.push(`⚠️ Could not assign role **${safeRoleName}** — please grant it manually and check bot role position.`);
  }

  if (updated?.character_name) {
    const desiredNickname = truncateSafe(updated.character_name, CHARACTER_NAME_MAX_LENGTH, "");
    if (updated.character_name.length > CHARACTER_NAME_MAX_LENGTH) {
      notes.push(`ℹ️ Character name exceeded 32 chars; nickname was truncated to "${escapeMarkdownAndLinks(desiredNickname)}".`);
    }
    try {
      await applicantMember.setNickname(desiredNickname, `Application approved by ${interaction.user.username} (${interaction.user.id})`);
    } catch (err) {
      logError("Failed to set approved applicant nickname", err, {
        applicationId: application.id,
        userId: application.user_id,
      });
      notes.push(
        `⚠️ Could not set nickname to "${escapeMarkdownAndLinks(desiredNickname)}" — check bot permissions/role hierarchy (or if the user is the server owner).`,
      );
    }
  }

  const dmResult = await sendMemberDmSafe(
    applicantMember,
    `Your faction membership application${updated?.character_name ? ` for **${escapeMarkdownAndLinks(updated.character_name)}**` : ""} has been **APPROVED**! Role granted: **${safeRoleName}**. Welcome to the faction.`,
  );
  if (dmResult.dmDisabled) {
    notes.push("⚠️ Could not DM the applicant (DMs are disabled). Please notify them in this ticket before closing.");
  } else if (!dmResult.dmSent) {
    notes.push("⚠️ Could not DM the applicant due to a Discord error. Please notify them in this ticket before closing.");
  }

  if (updated) {
    await editMessageByIdSafe(
      interaction.channel,
      parsed.messageId,
      buildApplicationReviewMessage(updated),
      "Failed to update original application summary message after approval",
    );
  }

  if (isGuildTextSendable(interaction.channel)) {
    const charLabel = updated?.character_name ? ` (**${escapeMarkdownAndLinks(updated.character_name)}**)` : "";
    await interaction.channel
      .send({
        content: `✅ <@${application.user_id}>${charLabel}'s application has been **APPROVED** by <@${interaction.user.id}> with role **${safeRoleName}**.`,
        allowedMentions: { users: [application.user_id] },
      })
      .catch(() => undefined);
  }

  if (notes.length > 0) {
    await interaction
      .followUp({ content: notes.join("\n"), flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } })
      .catch(() => undefined);
  }

  await postToLogChannel(
    interaction.client,
    buildLogEmbed(
      "Application Approved",
      {
        Applicant: `<@${application.user_id}>`,
        "Character Name": updated?.character_name ? escapeMarkdownAndLinks(updated.character_name) : "—",
        "Application ID": application.id,
        "Approved By": `<@${interaction.user.id}>`,
        "Role Granted": `<@&${role.id}> (${safeRoleName})`,
        "Approved At": formatDiscordTimestamp(updated?.reviewed_at, "f"),
        "DM Status": dmResult.dmSent ? "Sent" : dmResult.dmDisabled ? "DMs Closed" : "Failed",
      },
      COLORS.approved,
    ),
  );
}

/** Opens the Rejection Reason modal (must stay un-deferred for showModal). */
export async function openRejectModal(interaction: ButtonInteraction): Promise<void> {
  const guild = interaction.guild;
  const channelId = interaction.channelId;
  if (!guild || !channelId) {
    await safeRespondEphemeral(interaction, "This action can only be used inside a server ticket channel.");
    return;
  }

  const ctx = await loadAuthorizedStaffContext(guild, interaction.user.id, channelId, {
    allowedStatuses: ["PENDING"],
    wrongStatusMessage: (status) => `This application is already ${status}.`,
  });
  if (!ctx.ok) {
    await safeRespondEphemeral(interaction, ctx.reason);
    return;
  }

  await interaction.showModal(
    buildReasonModal(
      buildRejectModalId(ctx.application!.id, interaction.message.id),
      "Reject Application",
      MODAL_FIELDS.rejectionReason,
      "Rejection Reason",
      "Provide a clear reason (shown to the applicant and logged).",
    ),
  );
}

/** Opens the Character Kill (CK) Reason modal (must stay un-deferred for showModal). */
export async function openCkModal(interaction: ButtonInteraction): Promise<void> {
  const guild = interaction.guild;
  const channelId = interaction.channelId;
  if (!guild || !channelId) {
    await safeRespondEphemeral(interaction, "This action can only be used inside a server ticket channel.");
    return;
  }

  const ctx = await loadAuthorizedStaffContext(guild, interaction.user.id, channelId, {
    allowedStatuses: ["APPROVED"],
    wrongStatusMessage: (status) => `Only an approved member can be CK'd. This application is currently ${status}.`,
  });
  if (!ctx.ok) {
    await safeRespondEphemeral(interaction, ctx.reason);
    return;
  }

  await interaction.showModal(
    buildReasonModal(
      buildCkModalId(ctx.application!.id, interaction.message.id),
      "Character Kill (CK)",
      MODAL_FIELDS.ckReason,
      "CK Reason",
      "Provide the approved CK reason (shown in the ticket and logged).",
    ),
  );
}
