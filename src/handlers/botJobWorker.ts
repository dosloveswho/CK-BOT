import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  Client,
  EmbedBuilder,
  GuildMember,
  PermissionFlagsBits,
  TextChannel,
  ThreadAutoArchiveDuration,
} from "discord.js";
import { config } from "../config";
import { SNOWFLAKE_RE } from "../customIds";
import { ApplicationsRepo } from "../db/applicationsRepo";
import { BotJobsRepo } from "../db/botJobsRepo";
import { PortalExtrasRepo } from "../db/portalExtrasRepo";
import { RoleRequestsRepo } from "../db/roleRequestsRepo";
import { AnnouncementKind, ApplicationRow, BotJobRow } from "../types";
import { buildLogEmbed, COLORS, EMBED_LIMITS, formatAgreementVersion, formatStatusBadge } from "../utils/embeds";
import { logError, logInfo, logWarn, postToLogChannel } from "../utils/logger";
import { handleMemberCacheUpdate, syncGuildMembersCache } from "./memberRosterSync";
import { buildPrimaryRoleRefs, mirrorRoleChanges, pullSyncFromMirrorToPrimary } from "./mirrorRoleSync";
import { syncGuildRolesCache } from "./roleCacheSync";
import { escapeMarkdownAndLinks, normalizeInput, sanitizeChannelNameFragment, truncateSafe } from "../utils/sanitize";

const MAX_CLAIM_BATCH = 5;
const DISCORD_NICKNAME_MAX = 32;

let pollTimer: NodeJS.Timeout | null = null;
let isPolling = false;
let stopped = false;

function getDiscordErrorCode(err: unknown): number | undefined {
  if (typeof err !== "object" || err === null) return undefined;
  const candidate = err as { code?: unknown; rawError?: { code?: unknown } };
  if (typeof candidate.code === "number") return candidate.code;
  if (typeof candidate.rawError?.code === "number") return candidate.rawError.code;
  return undefined;
}

function getString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function buildPortalLinkRow(applicationId: string): ActionRowBuilder<ButtonBuilder>[] {
  if (!config.WEB_PORTAL_URL) return [];
  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setStyle(ButtonStyle.Link)
        .setLabel("Open in Web Portal")
        .setURL(`${config.WEB_PORTAL_URL}/staff/applications/${applicationId}`),
    ),
  ];
}

function portalUrlField(applicationId: string): Record<string, string> {
  if (!config.WEB_PORTAL_URL) return {};
  return { Portal: `${config.WEB_PORTAL_URL}/staff/applications/${applicationId}` };
}

function formatApplicant(app: ApplicationRow): string {
  return `<@${app.user_id}> (${escapeMarkdownAndLinks(app.username)})`;
}

function formatCharacterName(app: ApplicationRow): string {
  return app.character_name ? escapeMarkdownAndLinks(app.character_name) : "—";
}

async function fetchGuildMemberFresh(client: Client, userId: string): Promise<
  | { ok: true; member: GuildMember }
  | { ok: false; kind: "not_found" }
  | { ok: false; kind: "transient"; error: string }
> {
  try {
    const guild = await client.guilds.fetch(config.DISCORD_GUILD_ID);
    const member = await guild.members.fetch({ user: userId, force: true });
    return { ok: true, member };
  } catch (err) {
    if (getDiscordErrorCode(err) === 10007) {
      return { ok: false, kind: "not_found" };
    }
    return { ok: false, kind: "transient", error: err instanceof Error ? err.message : String(err) };
  }
}

async function sendUserDmSafe(client: Client, userId: string, content: string): Promise<string | null> {
  try {
    const user = await client.users.fetch(userId);
    await user.send({
      content: truncateSafe(content, 1950),
      allowedMentions: { parse: [] },
    });
    return null;
  } catch (err) {
    const code = getDiscordErrorCode(err);
    if (code === 50007) return "Applicant DMs are closed; DM was not delivered.";
    if (code === 10013) return "Discord user was not found; DM was skipped.";
    logWarn("Failed to deliver applicant DM for bot job", {
      userId,
      code,
      error: err instanceof Error ? err.message : String(err),
    });
    return "Applicant DM failed to deliver.";
  }
}

async function handleNotifySubmitted(client: Client, job: BotJobRow): Promise<void> {
  if (!job.application_id) {
    await BotJobsRepo.fail(job.id, "Missing application_id for NOTIFY_SUBMITTED.", false);
    return;
  }
  const app = await ApplicationsRepo.getById(job.application_id);
  if (!app) {
    await BotJobsRepo.fail(job.id, "Application record not found.", false);
    return;
  }

  const targetChannelId = config.APPLICATION_REVIEW_CHANNEL_ID ?? config.APPLICATION_LOG_CHANNEL_ID;
  const channel = await client.channels.fetch(targetChannelId).catch(() => null);
  if (!channel || !channel.isTextBased() || channel.isDMBased() || !("send" in channel)) {
    await BotJobsRepo.fail(job.id, "Review/log channel is unreachable or not a sendable guild channel.", true);
    return;
  }

  const embed = buildLogEmbed(
    "New Web Application Submitted",
    {
      Applicant: formatApplicant(app),
      "Character Name": formatCharacterName(app),
      "IC / OOC Age": `${app.character_age ?? "—"} / ${app.ooc_age ?? "—"}`,
      Status: formatStatusBadge(app.status),
      Agreement: app.agreement_accepted ? `Accepted (${formatAgreementVersion(app.agreement_version)})` : "Pending",
      "Application ID": app.id,
    },
    COLORS.pending,
  );

  const sent = await channel.send({
    embeds: [embed],
    components: buildPortalLinkRow(app.id),
    allowedMentions: { parse: [] },
  });

  await BotJobsRepo.complete(job.id, { discord_message_id: sent.id });
}

async function handleApproveSync(client: Client, job: BotJobRow): Promise<void> {
  if (!job.application_id) {
    await BotJobsRepo.fail(job.id, "Missing application_id for APPROVE_SYNC.", false);
    return;
  }
  const app = await ApplicationsRepo.getById(job.application_id);
  if (!app) {
    await BotJobsRepo.fail(job.id, "Application record not found.", false);
    return;
  }

  const payload = job.payload ?? {};
  const roleId = getString(payload.role_id) ?? app.assigned_role_id;
  const staffId = getString(payload.staff_id) ?? app.reviewed_by;

  if (!roleId || !SNOWFLAKE_RE.test(roleId)) {
    await BotJobsRepo.fail(job.id, "Missing or invalid role_id in APPROVE_SYNC payload.", false);
    return;
  }
  if (!config.APPROVED_ROLE_IDS.includes(roleId)) {
    await BotJobsRepo.fail(job.id, `Role ${roleId} is not in APPROVED_ROLE_IDS.`, false);
    return;
  }

  const guild = await client.guilds.fetch(config.DISCORD_GUILD_ID);
  const botMember = await guild.members.fetchMe();
  const role = await guild.roles.fetch(roleId).catch(() => null);
  if (!role || role.id === guild.id || role.managed) {
    await BotJobsRepo.fail(job.id, `Role ${roleId} does not exist or cannot be manually assigned.`, false);
    return;
  }
  if (!botMember.permissions.has(PermissionFlagsBits.ManageRoles) || !role.editable) {
    await BotJobsRepo.fail(
      job.id,
      `Bot cannot assign role "${role.name}" (check ManageRoles permission and role hierarchy).`,
      true,
    );
    return;
  }

  const memberResult = await fetchGuildMemberFresh(client, app.user_id);
  if (!memberResult.ok) {
    if (memberResult.kind === "not_found") {
      await BotJobsRepo.fail(job.id, "Applicant is no longer in the Discord server.", false);
    } else {
      await BotJobsRepo.fail(job.id, `Failed to fetch applicant member: ${memberResult.error}`, true);
    }
    return;
  }

  const member = memberResult.member;
  await member.roles.add(roleId, `Application ${app.id} approved via web portal`);
  await handleMemberCacheUpdate(member);
  await mirrorRoleChanges(client, {
    userId: app.user_id,
    add: [{ roleId, roleName: role.name }],
    reason: "Application approved",
  });

  const warnings: string[] = [];

  if (app.character_name) {
    const cleanedName = normalizeInput(app.character_name, { allowNewlines: false });
    const nickname = cleanedName.slice(0, DISCORD_NICKNAME_MAX).trim();
    if (nickname.length > 0) {
      if (cleanedName.length > DISCORD_NICKNAME_MAX) {
        warnings.push(`Nickname truncated to ${DISCORD_NICKNAME_MAX} characters.`);
      }
      try {
        await member.setNickname(nickname, `IC name set for approved application ${app.id}`);
      } catch (err) {
        logWarn("Failed to set nickname during APPROVE_SYNC", {
          jobId: job.id,
          userId: app.user_id,
          code: getDiscordErrorCode(err),
          error: err instanceof Error ? err.message : String(err),
        });
        warnings.push("Could not set applicant nickname (check ManageNicknames and role hierarchy).");
      }
    }
  }

  const dmWarning = await sendUserDmSafe(
    client,
    app.user_id,
    `Your membership application${app.character_name ? ` for **${escapeMarkdownAndLinks(app.character_name)}**` : ""} has been **APPROVED**. Welcome to the faction!`,
  );
  if (dmWarning) warnings.push(dmWarning);

  await postToLogChannel(
    client,
    buildLogEmbed(
      "Application Approved (Web Portal)",
      {
        Applicant: formatApplicant(app),
        "Character Name": formatCharacterName(app),
        "Approved By": staffId ? `<@${staffId}>` : "Staff",
        "Role Granted": `<@&${roleId}>`,
        "Application ID": app.id,
        ...(warnings.length > 0 ? { Warnings: warnings.join(" ") } : {}),
        ...portalUrlField(app.id),
      },
      COLORS.approved,
    ),
  );

  await BotJobsRepo.complete(job.id, {
    last_error: warnings.length > 0 ? warnings.join(" ") : null,
  });
}

async function handleRejectSync(client: Client, job: BotJobRow): Promise<void> {
  if (!job.application_id) {
    await BotJobsRepo.fail(job.id, "Missing application_id for REJECT_SYNC.", false);
    return;
  }
  const app = await ApplicationsRepo.getById(job.application_id);
  if (!app) {
    await BotJobsRepo.fail(job.id, "Application record not found.", false);
    return;
  }

  const payload = job.payload ?? {};
  const reason = getString(payload.reason) ?? app.rejection_reason ?? "No reason provided.";
  const staffId = getString(payload.staff_id) ?? app.reviewed_by;

  const warnings: string[] = [];
  const dmWarning = await sendUserDmSafe(
    client,
    app.user_id,
    `Your membership application${app.character_name ? ` for **${escapeMarkdownAndLinks(app.character_name)}**` : ""} has been **REJECTED**.\nReason: ${escapeMarkdownAndLinks(reason)}`,
  );
  if (dmWarning) warnings.push(dmWarning);

  await postToLogChannel(
    client,
    buildLogEmbed(
      "Application Rejected (Web Portal)",
      {
        Applicant: formatApplicant(app),
        "Character Name": formatCharacterName(app),
        "Rejected By": staffId ? `<@${staffId}>` : "Staff",
        Reason: escapeMarkdownAndLinks(reason),
        "Application ID": app.id,
        ...(warnings.length > 0 ? { Warnings: warnings.join(" ") } : {}),
        ...portalUrlField(app.id),
      },
      COLORS.rejected,
    ),
  );

  await BotJobsRepo.complete(job.id, {
    last_error: warnings.length > 0 ? warnings.join(" ") : null,
  });
}

async function handleCkSync(client: Client, job: BotJobRow): Promise<void> {
  if (!job.application_id) {
    await BotJobsRepo.fail(job.id, "Missing application_id for CK_SYNC.", false);
    return;
  }
  const app = await ApplicationsRepo.getById(job.application_id);
  if (!app) {
    await BotJobsRepo.fail(job.id, "Application record not found.", false);
    return;
  }

  const payload = job.payload ?? {};
  const reason = getString(payload.reason) ?? app.ck_reason ?? "No reason provided.";
  const roleId = getString(payload.role_id) ?? app.assigned_role_id;
  const staffId = getString(payload.staff_id) ?? app.ck_by;
  const warnings: string[] = [];

  if (roleId && SNOWFLAKE_RE.test(roleId)) {
    const memberResult = await fetchGuildMemberFresh(client, app.user_id);
    if (!memberResult.ok) {
      if (memberResult.kind === "not_found") {
        warnings.push("Applicant is no longer in the Discord server; role removal skipped.");
      } else {
        await BotJobsRepo.fail(job.id, `Failed to fetch member for CK role removal: ${memberResult.error}`, true);
        return;
      }
    } else if (memberResult.member.roles.cache.has(roleId)) {
      try {
        await memberResult.member.roles.remove(roleId, `Application ${app.id} CK'd via web portal`);
      } catch (err) {
        logWarn("Failed to remove role during CK_SYNC", {
          jobId: job.id,
          userId: app.user_id,
          roleId,
          code: getDiscordErrorCode(err),
          error: err instanceof Error ? err.message : String(err),
        });
        warnings.push("Could not remove the granted faction role (check ManageRoles and role hierarchy).");
      }
    }
    const primaryRoleName =
      memberResult.ok ? (memberResult.member.guild.roles.cache.get(roleId)?.name ?? null) : null;
    await mirrorRoleChanges(client, {
      userId: app.user_id,
      remove: [{ roleId, roleName: primaryRoleName }],
      reason: "Member CK",
    });
  }

  const dmWarning = await sendUserDmSafe(
    client,
    app.user_id,
    `Your character${app.character_name ? ` **${escapeMarkdownAndLinks(app.character_name)}**` : ""} has been marked **CK (Character Killed)**.\nReason: ${escapeMarkdownAndLinks(reason)}`,
  );
  if (dmWarning) warnings.push(dmWarning);

  await postToLogChannel(
    client,
    buildLogEmbed(
      "Member CK'd (Web Portal)",
      {
        Applicant: formatApplicant(app),
        "Character Name": formatCharacterName(app),
        "CK'd By": staffId ? `<@${staffId}>` : "Staff",
        ...(roleId ? { "Role Removed": `<@&${roleId}>` } : {}),
        Reason: escapeMarkdownAndLinks(reason),
        "Application ID": app.id,
        ...(warnings.length > 0 ? { Warnings: warnings.join(" ") } : {}),
        ...portalUrlField(app.id),
      },
      COLORS.ck,
    ),
  );

  await BotJobsRepo.complete(job.id, {
    last_error: warnings.length > 0 ? warnings.join(" ") : null,
  });
}

async function handleOpenInterview(client: Client, job: BotJobRow): Promise<void> {
  if (!job.application_id) {
    await BotJobsRepo.fail(job.id, "Missing application_id for OPEN_INTERVIEW.", false);
    return;
  }
  const app = await ApplicationsRepo.getById(job.application_id);
  if (!app) {
    await BotJobsRepo.fail(job.id, "Application record not found.", false);
    return;
  }

  if (app.interview_thread_id) {
    await BotJobsRepo.complete(job.id, {
      discord_thread_id: app.interview_thread_id,
      last_error: "Interview thread already existed.",
    });
    return;
  }

  const targetChannelId = config.APPLICATION_REVIEW_CHANNEL_ID ?? config.APPLICATION_LOG_CHANNEL_ID;
  const channel = await client.channels.fetch(targetChannelId).catch(() => null);
  if (!channel || !(channel instanceof TextChannel)) {
    await BotJobsRepo.fail(
      job.id,
      "APPLICATION_REVIEW_CHANNEL_ID (or APPLICATION_LOG_CHANNEL_ID fallback) must be a standard guild text channel to create private interview threads.",
      false,
    );
    return;
  }

  const botMember = await channel.guild.members.fetchMe();
  const perms = channel.permissionsFor(botMember);
  const required: Array<[bigint, string]> = [
    [PermissionFlagsBits.ViewChannel, "ViewChannel"],
    [PermissionFlagsBits.CreatePrivateThreads, "CreatePrivateThreads"],
    [PermissionFlagsBits.SendMessagesInThreads, "SendMessagesInThreads"],
    [PermissionFlagsBits.EmbedLinks, "EmbedLinks"],
  ];
  const missing = required.filter(([flag]) => !perms?.has(flag)).map(([, label]) => label);
  if (missing.length > 0) {
    await BotJobsRepo.fail(job.id, `Missing permissions in #${channel.name}: ${missing.join(", ")}.`, true);
    return;
  }

  const slug = sanitizeChannelNameFragment(app.character_name ?? app.username, 60);
  const threadName = `interview-${slug}-${app.id.slice(0, 8)}`;

  const thread = await channel.threads.create({
    name: threadName,
    autoArchiveDuration: ThreadAutoArchiveDuration.OneWeek,
    type: ChannelType.PrivateThread,
    invitable: false,
    reason: `Interview thread opened for application ${app.id}`,
  });

  // Persist interview_thread_id immediately after creation so retries never open duplicate threads.
  await BotJobsRepo.setApplicationInterviewThread(app.id, thread.id);

  const warnings: string[] = [];

  try {
    await thread.members.add(app.user_id);
  } catch (err) {
    logWarn("Failed to add applicant to interview thread", {
      jobId: job.id,
      threadId: thread.id,
      userId: app.user_id,
      code: getDiscordErrorCode(err),
      error: err instanceof Error ? err.message : String(err),
    });
    warnings.push("Could not add applicant to interview thread (they may have left the server).");
  }

  if (job.requested_by && SNOWFLAKE_RE.test(job.requested_by) && job.requested_by !== app.user_id) {
    try {
      await thread.members.add(job.requested_by);
    } catch (err) {
      logWarn("Failed to add requesting staff member to interview thread", {
        jobId: job.id,
        threadId: thread.id,
        staffId: job.requested_by,
        code: getDiscordErrorCode(err),
        error: err instanceof Error ? err.message : String(err),
      });
      warnings.push("Could not add requesting staff member to interview thread.");
    }
  }

  const sent = await thread.send({
    embeds: [
      buildLogEmbed(
        "Application Interview Thread",
        {
          Applicant: formatApplicant(app),
          "Character Name": formatCharacterName(app),
          "IC / OOC Age": `${app.character_age ?? "—"} / ${app.ooc_age ?? "—"}`,
          Status: formatStatusBadge(app.status),
          "Requested By": job.requested_by && SNOWFLAKE_RE.test(job.requested_by) ? `<@${job.requested_by}>` : "Staff",
          "Application ID": app.id,
        },
        COLORS.info,
      ),
    ],
    components: buildPortalLinkRow(app.id),
    allowedMentions: { parse: [] },
  });

  await BotJobsRepo.complete(job.id, {
    discord_thread_id: thread.id,
    discord_message_id: sent.id,
    last_error: warnings.length > 0 ? warnings.join(" ") : null,
  });
}

async function handleRoleRequestNotify(client: Client, job: BotJobRow): Promise<void> {
  if (!job.role_request_id) {
    await BotJobsRepo.fail(job.id, "Missing role_request_id for ROLE_REQUEST_NOTIFY.", false);
    return;
  }
  const req = await RoleRequestsRepo.getById(job.role_request_id);
  if (!req) {
    await BotJobsRepo.fail(job.id, "Role request record not found.", false);
    return;
  }

  const targetChannelId = config.APPLICATION_REVIEW_CHANNEL_ID ?? config.APPLICATION_LOG_CHANNEL_ID;
  const channel = await client.channels.fetch(targetChannelId).catch(() => null);
  if (!channel || !channel.isTextBased() || channel.isDMBased() || !("send" in channel)) {
    await BotJobsRepo.fail(job.id, "Review/log channel is unreachable or not a sendable guild channel.", true);
    return;
  }

  const components = config.WEB_PORTAL_URL
    ? [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setStyle(ButtonStyle.Link)
            .setLabel("Review Role Requests")
            .setURL(`${config.WEB_PORTAL_URL}/staff/roles`),
        ),
      ]
    : [];

  const embed = buildLogEmbed(
    "New Role / Promotion Request",
    {
      Member: `<@${req.user_id}> (${escapeMarkdownAndLinks(req.username)})`,
      "Current Role": req.current_role_name ? escapeMarkdownAndLinks(req.current_role_name) : "None",
      "Requested Role": `<@&${req.requested_role_id}> (${escapeMarkdownAndLinks(req.requested_role_name)})`,
      Reason: escapeMarkdownAndLinks(req.reason),
      "Request ID": req.id,
    },
    COLORS.pending,
  );

  const sent = await channel.send({
    embeds: [embed],
    components,
    allowedMentions: { parse: [] },
  });

  await BotJobsRepo.complete(job.id, { discord_message_id: sent.id });
}

async function handleRoleChangeSync(client: Client, job: BotJobRow): Promise<void> {
  const payload = job.payload ?? {};
  const mode = getString(payload.mode) ?? "swap_role";
  const kind = getString(payload.kind) ?? "promotion";
  const userId = getString(payload.user_id);
  const newRoleId = getString(payload.new_role_id);
  const newRoleName = getString(payload.new_role_name) ?? newRoleId ?? "Unknown Role";
  const staffId = getString(payload.staff_id);
  const reason = getString(payload.reason);

  if (!userId || !SNOWFLAKE_RE.test(userId)) {
    await BotJobsRepo.fail(job.id, "Missing or invalid user_id in ROLE_CHANGE_SYNC payload.", false);
    return;
  }

  const warnings: string[] = [];

  if (mode === "notify_rejected") {
    const dmWarning = await sendUserDmSafe(
      client,
      userId,
      `Your role request for **${escapeMarkdownAndLinks(newRoleName)}** has been **REJECTED**.${reason ? `\nReason: ${escapeMarkdownAndLinks(reason)}` : ""}`,
    );
    if (dmWarning) warnings.push(dmWarning);

    await postToLogChannel(
      client,
      buildLogEmbed(
        "Role Request Rejected",
        {
          Member: `<@${userId}>`,
          "Requested Role": newRoleId && SNOWFLAKE_RE.test(newRoleId) ? `<@&${newRoleId}>` : escapeMarkdownAndLinks(newRoleName),
          "Reviewed By": staffId && SNOWFLAKE_RE.test(staffId) ? `<@${staffId}>` : "Staff",
          ...(reason ? { Reason: escapeMarkdownAndLinks(reason) } : {}),
          ...(warnings.length > 0 ? { Warnings: warnings.join(" ") } : {}),
        },
        COLORS.rejected,
      ),
    );

    await BotJobsRepo.complete(job.id, { last_error: warnings.length > 0 ? warnings.join(" ") : null });
    return;
  }

  if (!newRoleId || !SNOWFLAKE_RE.test(newRoleId)) {
    await BotJobsRepo.fail(job.id, "Missing or invalid new_role_id in ROLE_CHANGE_SYNC payload.", false);
    return;
  }
  if (!config.APPROVED_ROLE_IDS.includes(newRoleId)) {
    await BotJobsRepo.fail(job.id, `Role ${newRoleId} is not in APPROVED_ROLE_IDS.`, false);
    return;
  }

  const guild = await client.guilds.fetch(config.DISCORD_GUILD_ID);
  const botMember = await guild.members.fetchMe();
  const targetRole = await guild.roles.fetch(newRoleId).catch(() => null);
  if (!targetRole || targetRole.id === guild.id || targetRole.managed) {
    await BotJobsRepo.fail(job.id, `Role ${newRoleId} does not exist or cannot be manually assigned.`, false);
    return;
  }
  if (!botMember.permissions.has(PermissionFlagsBits.ManageRoles) || !targetRole.editable) {
    await BotJobsRepo.fail(
      job.id,
      `Bot cannot assign role "${targetRole.name}" (check ManageRoles permission and role hierarchy).`,
      true,
    );
    return;
  }

  const memberResult = await fetchGuildMemberFresh(client, userId);
  if (!memberResult.ok) {
    if (memberResult.kind === "not_found") {
      await BotJobsRepo.fail(job.id, "Member is no longer in the Discord server.", false);
    } else {
      await BotJobsRepo.fail(job.id, `Failed to fetch member: ${memberResult.error}`, true);
    }
    return;
  }

  const member = memberResult.member;
  const auditReason =
    kind === "promotion"
      ? `Member promoted via web portal${staffId ? ` by ${staffId}` : ""}`
      : `Role request approved via web portal${staffId ? ` by ${staffId}` : ""}`;

  // Swap mode: remove any other allowlisted rank roles currently held by this member.
  const removedRoleIds: string[] = [];
  for (const existingRoleId of config.APPROVED_ROLE_IDS) {
    if (existingRoleId === newRoleId) continue;
    if (!member.roles.cache.has(existingRoleId)) continue;
    const oldRole = guild.roles.cache.get(existingRoleId);
    if (oldRole && !oldRole.editable) {
      warnings.push(`Could not remove previous role "${oldRole.name}" (role hierarchy).`);
      continue;
    }
    try {
      await member.roles.remove(existingRoleId, auditReason);
      removedRoleIds.push(existingRoleId);
    } catch (err) {
      logWarn("Failed to remove previous allowlisted role during ROLE_CHANGE_SYNC", {
        jobId: job.id,
        userId,
        existingRoleId,
        code: getDiscordErrorCode(err),
        error: err instanceof Error ? err.message : String(err),
      });
      warnings.push(`Could not remove previous role (${existingRoleId}).`);
    }
  }

  if (!member.roles.cache.has(newRoleId)) {
    await member.roles.add(newRoleId, auditReason);
  }
  const refreshedMember = await guild.members.fetch({ user: userId, force: true }).catch(() => member);
  await handleMemberCacheUpdate(refreshedMember);

  const mirrorRemoveIds = config.APPROVED_ROLE_IDS.filter((id) => id !== newRoleId);
  await mirrorRoleChanges(client, {
    userId,
    remove: buildPrimaryRoleRefs(guild, mirrorRemoveIds),
    add: [{ roleId: newRoleId, roleName: targetRole.name }],
    reason: kind === "promotion" ? "Member promoted" : "Role request approved",
  });

  const heading = kind === "promotion" ? "Member Promoted (Web Portal)" : "Role Request Approved (Web Portal)";
  const sendDm = payload.send_dm !== false;
  const dmText =
    kind === "promotion"
      ? `Your faction rank has been updated to **${escapeMarkdownAndLinks(targetRole.name)}**!${reason ? `\nNote: ${escapeMarkdownAndLinks(reason)}` : ""}`
      : `Your role request for **${escapeMarkdownAndLinks(targetRole.name)}** has been **APPROVED**!${reason ? `\nNote: ${escapeMarkdownAndLinks(reason)}` : ""}`;

  if (sendDm) {
    const dmWarning = await sendUserDmSafe(client, userId, dmText);
    if (dmWarning) warnings.push(dmWarning);
  }

  await postToLogChannel(
    client,
    buildLogEmbed(
      heading,
      {
        Member: `<@${userId}>`,
        ...(removedRoleIds.length > 0 ? { "Previous Role(s) Removed": removedRoleIds.map((r) => `<@&${r}>`).join(", ") } : {}),
        "New Role": `<@&${newRoleId}>`,
        "Updated By": staffId && SNOWFLAKE_RE.test(staffId) ? `<@${staffId}>` : "Staff",
        ...(reason ? { Reason: escapeMarkdownAndLinks(reason) } : {}),
        ...(warnings.length > 0 ? { Warnings: warnings.join(" ") } : {}),
        ...(job.application_id ? portalUrlField(job.application_id) : {}),
      },
      COLORS.approved,
    ),
  );

  await BotJobsRepo.complete(job.id, { last_error: warnings.length > 0 ? warnings.join(" ") : null });
}

async function handleDirectCkSync(client: Client, job: BotJobRow): Promise<void> {
  const payload = job.payload ?? {};
  const userId = getString(payload.user_id);
  const staffId = getString(payload.staff_id);
  const reason = getString(payload.reason) ?? "Marked CK via staff roster.";

  if (!userId || !SNOWFLAKE_RE.test(userId)) {
    await BotJobsRepo.fail(job.id, "Missing or invalid user_id in DIRECT_CK_SYNC payload.", false);
    return;
  }

  const warnings: string[] = [];
  const removedRoleIds: string[] = [];
  const memberResult = await fetchGuildMemberFresh(client, userId);

  if (!memberResult.ok) {
    if (memberResult.kind === "not_found") {
      warnings.push("Member is no longer in the Discord server; role removal skipped.");
    } else {
      await BotJobsRepo.fail(job.id, `Failed to fetch member for direct CK: ${memberResult.error}`, true);
      return;
    }
  } else {
    const member = memberResult.member;
    for (const roleId of config.APPROVED_ROLE_IDS) {
      if (!member.roles.cache.has(roleId)) continue;
      const role = member.guild.roles.cache.get(roleId);
      if (role && !role.editable) {
        warnings.push(`Could not remove role "${role.name}" (role hierarchy).`);
        continue;
      }
      try {
        await member.roles.remove(roleId, `Direct CK via web portal${staffId ? ` by ${staffId}` : ""}`);
        removedRoleIds.push(roleId);
      } catch (err) {
        logWarn("Failed to remove allowlisted role during DIRECT_CK_SYNC", {
          jobId: job.id,
          userId,
          roleId,
          code: getDiscordErrorCode(err),
        });
        warnings.push(`Could not remove role (${roleId}).`);
      }
    }
    const refreshedMember = await member.guild.members.fetch({ user: userId, force: true }).catch(() => member);
    await handleMemberCacheUpdate(refreshedMember);
    await mirrorRoleChanges(client, {
      userId,
      remove: buildPrimaryRoleRefs(member.guild, config.APPROVED_ROLE_IDS),
      reason: "Member CK",
    });
  }

  const dmWarning = await sendUserDmSafe(
    client,
    userId,
    `Your character has been marked **CK (Character Killed)**.\nReason: ${escapeMarkdownAndLinks(reason)}`,
  );
  if (dmWarning) warnings.push(dmWarning);

  await postToLogChannel(
    client,
    buildLogEmbed(
      "Member CK'd (Direct Roster Action)",
      {
        Member: `<@${userId}>`,
        "CK'd By": staffId && SNOWFLAKE_RE.test(staffId) ? `<@${staffId}>` : "Staff",
        ...(removedRoleIds.length > 0
          ? { "Role(s) Removed": removedRoleIds.map((r) => `<@&${r}>`).join(", ") }
          : {}),
        Reason: escapeMarkdownAndLinks(reason),
        ...(warnings.length > 0 ? { Warnings: warnings.join(" ") } : {}),
      },
      COLORS.ck,
    ),
  );

  await BotJobsRepo.complete(job.id, { last_error: warnings.length > 0 ? warnings.join(" ") : null });
}

async function handleForceRosterSync(client: Client, job: BotJobRow): Promise<void> {
  const payload = job.payload ?? {};
  const mode = getString(payload.mode);

  if (mode === "mirror_pull") {
    const syncNicknames = payload.sync_nicknames !== false;
    const summary = await pullSyncFromMirrorToPrimary(client, { syncNicknames });
    const guild = await client.guilds.fetch(config.DISCORD_GUILD_ID);
    await syncGuildRolesCache(guild);
    await syncGuildMembersCache(guild);
    const note =
      summary.errors > 0
        ? `Synced (${summary.rolesUpdated} ranks, ${summary.divisionsUpdated} divisions, ${summary.nicknamesUpdated} nicks; ${summary.errors} skipped/failed).`
        : null;
    await BotJobsRepo.complete(job.id, { last_error: note });
    return;
  }

  const guild = await client.guilds.fetch(config.DISCORD_GUILD_ID);
  await syncGuildRolesCache(guild);
  await syncGuildMembersCache(guild);
  await BotJobsRepo.complete(job.id, { last_error: null });
}

async function handleDisciplineDm(client: Client, job: BotJobRow): Promise<void> {
  const payload = job.payload ?? {};
  const userId = getString(payload.user_id);
  const recordType = getString(payload.record_type) ?? "WARNING";
  const reason = getString(payload.reason) ?? "No reason provided.";
  const staffId = getString(payload.staff_id);
  const sendDm = payload.send_dm !== false;

  if (!userId || !SNOWFLAKE_RE.test(userId)) {
    await BotJobsRepo.fail(job.id, "Missing or invalid user_id in DISCIPLINE_DM payload.", false);
    return;
  }

  const label =
    recordType === "STRIKE"
      ? "Strike"
      : recordType === "COMMENDATION"
        ? "Commendation"
        : "Warning";
  const color =
    recordType === "STRIKE"
      ? COLORS.rejected
      : recordType === "COMMENDATION"
        ? COLORS.approved
        : COLORS.pending;

  const warnings: string[] = [];
  if (sendDm) {
    const dmText =
      recordType === "COMMENDATION"
        ? `You received a faction **Commendation**!\nNote: ${escapeMarkdownAndLinks(reason)}`
        : `You received a faction **${label}**.\nReason: ${escapeMarkdownAndLinks(reason)}`;
    const dmWarning = await sendUserDmSafe(client, userId, dmText);
    if (dmWarning) warnings.push(dmWarning);
  }

  await postToLogChannel(
    client,
    buildLogEmbed(
      `Member ${label} Issued`,
      {
        Member: `<@${userId}>`,
        Type: label,
        "Issued By": staffId && SNOWFLAKE_RE.test(staffId) ? `<@${staffId}>` : "Staff",
        Reason: escapeMarkdownAndLinks(reason),
        ...(warnings.length > 0 ? { Warnings: warnings.join(" ") } : {}),
      },
      color,
    ),
  );

  await BotJobsRepo.complete(job.id, { last_error: warnings.length > 0 ? warnings.join(" ") : null });
}

async function handleDivisionRoleSync(client: Client, job: BotJobRow): Promise<void> {
  const payload = job.payload ?? {};
  const userId = getString(payload.user_id);
  const newRoleId = getString(payload.new_role_id);
  const removeRoleIdsRaw = Array.isArray(payload.remove_role_ids) ? payload.remove_role_ids : [];
  const removeRoleIds = removeRoleIdsRaw.filter(
    (id): id is string => typeof id === "string" && SNOWFLAKE_RE.test(id) && id !== newRoleId,
  );
  const divisionName = getString(payload.division_name) ?? "None";
  const protectedSet = new Set([...config.DISPLAY_ONLY_ROLE_IDS, ...config.APPROVED_ROLE_IDS]);

  if (!userId || !SNOWFLAKE_RE.test(userId)) {
    await BotJobsRepo.fail(job.id, "Missing or invalid user_id in DIVISION_ROLE_SYNC payload.", false);
    return;
  }

  const memberResult = await fetchGuildMemberFresh(client, userId);
  if (!memberResult.ok) {
    if (memberResult.kind === "not_found") {
      await BotJobsRepo.fail(job.id, "Member is no longer in the Discord server.", false);
    } else {
      await BotJobsRepo.fail(job.id, `Failed to fetch member: ${memberResult.error}`, true);
    }
    return;
  }

  const member = memberResult.member;
  const warnings: string[] = [];

  for (const oldId of removeRoleIds) {
    if (protectedSet.has(oldId)) continue;
    if (!member.roles.cache.has(oldId)) continue;
    try {
      await member.roles.remove(oldId, `Division updated to ${divisionName} via web portal`);
    } catch (err) {
      logWarn("Failed to remove old division role", {
        jobId: job.id,
        userId,
        oldId,
        code: getDiscordErrorCode(err),
      });
      warnings.push(`Could not remove previous division role (${oldId}).`);
    }
  }

  if (newRoleId && SNOWFLAKE_RE.test(newRoleId) && !protectedSet.has(newRoleId)) {
    const role = await member.guild.roles.fetch(newRoleId).catch(() => null);
    if (!role || role.id === member.guild.id || role.managed || !role.editable) {
      logWarn("Could not assign primary division role", {
        jobId: job.id,
        userId,
        divisionName,
        newRoleId,
        found: Boolean(role),
        managed: role?.managed ?? false,
        editable: role?.editable ?? false,
        guildName: member.guild.name,
      });
      warnings.push(`Could not assign division role (${newRoleId}); check hierarchy/permissions.`);
    } else if (!member.roles.cache.has(newRoleId)) {
      await member.roles.add(newRoleId, `Division set to ${divisionName} via web portal`);
      logInfo("Assigned primary division role", {
        jobId: job.id,
        userId,
        divisionName,
        roleName: role.name,
      });
    }
  }

  const mirrorNewRoleIdRaw = getString(payload.mirror_new_role_id);
  const mirrorNewRoleId =
    mirrorNewRoleIdRaw && SNOWFLAKE_RE.test(mirrorNewRoleIdRaw) ? mirrorNewRoleIdRaw : null;
  const mirrorRemoveRaw = Array.isArray(payload.mirror_remove_role_ids) ? payload.mirror_remove_role_ids : [];
  const mirrorRemoveExplicit = mirrorRemoveRaw.filter(
    (id): id is string => typeof id === "string" && SNOWFLAKE_RE.test(id) && id !== mirrorNewRoleId,
  );

  const mirrorDivRemoveIds = removeRoleIds.filter((id) => !protectedSet.has(id));
  const mirrorRemoveRefs =
    mirrorRemoveExplicit.length > 0
      ? mirrorRemoveExplicit.map((id) => ({ roleId: id, roleName: null, mirrorRoleId: id }))
      : buildPrimaryRoleRefs(member.guild, mirrorDivRemoveIds);
  const mirrorAddRefs = mirrorNewRoleId
    ? [{ roleId: newRoleId ?? mirrorNewRoleId, roleName: divisionName, mirrorRoleId: mirrorNewRoleId }]
    : newRoleId && SNOWFLAKE_RE.test(newRoleId) && !protectedSet.has(newRoleId)
      ? buildPrimaryRoleRefs(member.guild, [newRoleId])
      : [];

  await mirrorRoleChanges(client, {
    userId,
    remove: mirrorRemoveRefs,
    add: mirrorAddRefs,
    reason: `Division set to ${divisionName}`,
  });

  await BotJobsRepo.complete(job.id, { last_error: warnings.length > 0 ? warnings.join(" ") : null });
}

function getAnnouncementMeta(kind: AnnouncementKind): { label: string; color: number } {
  switch (kind) {
    case "PROMOTION":
      return { label: "Promotion", color: COLORS.approved };
    case "RULE_UPDATE":
      return { label: "Rule Update", color: COLORS.pending };
    case "OPS":
      return { label: "Operations", color: COLORS.primary };
    case "NOTICE":
    default:
      return { label: "Notice", color: COLORS.info };
  }
}

async function handleAnnouncementPost(client: Client, job: BotJobRow): Promise<void> {
  const payload = job.payload ?? {};
  const announcementId = getString(payload.announcement_id);
  if (!announcementId) {
    await BotJobsRepo.fail(job.id, "Missing announcement_id in ANNOUNCEMENT_POST payload.", false);
    return;
  }

  const announcement = await PortalExtrasRepo.getAnnouncementById(announcementId);
  if (!announcement) {
    await BotJobsRepo.fail(job.id, "Announcement record not found.", false);
    return;
  }

  const channelId = await PortalExtrasRepo.getAnnouncementChannelId();
  if (!channelId || !SNOWFLAKE_RE.test(channelId)) {
    await BotJobsRepo.fail(
      job.id,
      "Announcement channel is not configured. Set Announcement Channel ID in Portal Settings.",
      false,
    );
    return;
  }

  const channel = await client.channels.fetch(channelId).catch(() => null);
  if (
    !channel ||
    channel.isDMBased() ||
    (channel.type !== ChannelType.GuildText && channel.type !== ChannelType.GuildAnnouncement) ||
    !("send" in channel)
  ) {
    await BotJobsRepo.fail(
      job.id,
      "Configured announcement channel is unreachable or not a guild text/announcement channel.",
      false,
    );
    return;
  }

  if (channel.guild.id !== config.DISCORD_GUILD_ID) {
    await BotJobsRepo.fail(
      job.id,
      "Configured announcement channel does not belong to the configured Discord server.",
      false,
    );
    return;
  }

  const botMember = await channel.guild.members.fetchMe();
  const perms = channel.permissionsFor(botMember);
  const required: Array<[bigint, string]> = [
    [PermissionFlagsBits.ViewChannel, "ViewChannel"],
    [PermissionFlagsBits.SendMessages, "SendMessages"],
    [PermissionFlagsBits.EmbedLinks, "EmbedLinks"],
  ];
  const missing = required.filter(([flag]) => !perms?.has(flag)).map(([, label]) => label);
  if (missing.length > 0) {
    await BotJobsRepo.fail(
      job.id,
      `Bot lacks required permissions in #${channel.name}: ${missing.join(", ")}.`,
      false,
    );
    return;
  }

  const kind = announcement.kind;
  const meta = getAnnouncementMeta(kind);
  const cleanTitle = normalizeInput(announcement.title, { allowNewlines: false }).replace(
    /@(everyone|here)/g,
    "@\u200b$1",
  );
  const safeTitle = truncateSafe(cleanTitle || "Announcement", EMBED_LIMITS.title);
  const safeBody = truncateSafe(escapeMarkdownAndLinks(announcement.body), EMBED_LIMITS.description);

  let portalHost = "Faction Portal";
  if (config.WEB_PORTAL_URL) {
    try {
      portalHost = new URL(config.WEB_PORTAL_URL).hostname;
    } catch {
      portalHost = "Faction Portal";
    }
  }

  const embed = new EmbedBuilder()
    .setColor(meta.color)
    .setAuthor({ name: meta.label })
    .setTitle(safeTitle)
    .setDescription(safeBody || "—")
    .setFooter({ text: truncateSafe(`${portalHost} · Posted via Web Portal`, EMBED_LIMITS.footer) });

  const createdMs = Date.parse(announcement.created_at);
  embed.setTimestamp(Number.isFinite(createdMs) ? new Date(createdMs) : new Date());

  const components = config.WEB_PORTAL_URL
    ? [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setStyle(ButtonStyle.Link)
            .setLabel("Open Portal")
            .setURL(config.WEB_PORTAL_URL),
        ),
      ]
    : [];

  const sent = await channel.send({
    embeds: [embed],
    components,
    allowedMentions: { parse: [] },
  });

  await PortalExtrasRepo.markAnnouncementDiscordPosted(announcement.id);
  await BotJobsRepo.complete(job.id, { discord_message_id: sent.id });
}

async function handleRulesReminderDm(client: Client, job: BotJobRow): Promise<void> {
  const payload = job.payload ?? {};
  const userId = getString(payload.user_id);
  if (!userId || !SNOWFLAKE_RE.test(userId)) {
    await BotJobsRepo.fail(job.id, "Missing or invalid user_id in RULES_REMINDER_DM payload.", false);
    return;
  }

  const rawVersion = getString(payload.rules_version) ?? config.AGREEMENT_VERSION;
  const formattedVersion = formatAgreementVersion(rawVersion);
  const safeVersion = escapeMarkdownAndLinks(formattedVersion);
  const dmText = config.WEB_PORTAL_URL
    ? `Reminder: Please review and acknowledge the latest faction rules (**${safeVersion}**) at ${config.WEB_PORTAL_URL}/rules`
    : `Reminder: Please review and acknowledge the latest faction rules (**${safeVersion}**) in the web portal.`;

  const dmWarning = await sendUserDmSafe(client, userId, dmText);
  await PortalExtrasRepo.upsertRulesReminder(userId, rawVersion);
  await BotJobsRepo.complete(job.id, { last_error: dmWarning });
}

async function handleLoaNotify(client: Client, job: BotJobRow): Promise<void> {
  const payload = job.payload ?? {};
  const userId = getString(payload.user_id);
  if (!userId || !SNOWFLAKE_RE.test(userId)) {
    await BotJobsRepo.fail(job.id, "Missing or invalid user_id in LOA_NOTIFY payload.", false);
    return;
  }

  const rawDecision = getString(payload.decision)?.toUpperCase();
  if (rawDecision !== "APPROVED" && rawDecision !== "REJECTED") {
    await BotJobsRepo.fail(job.id, "Missing or invalid decision in LOA_NOTIFY payload.", false);
    return;
  }

  const startDate = escapeMarkdownAndLinks(getString(payload.start_date) ?? "—");
  const endDate = escapeMarkdownAndLinks(getString(payload.end_date) ?? "—");
  const note = getString(payload.note);
  const staffId = getString(payload.staff_id);
  const isApproved = rawDecision === "APPROVED";

  const dmText = `Your **Leave of Absence** request (**${startDate}** to **${endDate}**) has been **${rawDecision}**.${
    note ? `\nNote: ${escapeMarkdownAndLinks(note)}` : ""
  }`;
  const dmWarning = await sendUserDmSafe(client, userId, dmText);

  await postToLogChannel(
    client,
    buildLogEmbed(
      isApproved ? "Leave of Absence Approved" : "Leave of Absence Rejected",
      {
        Member: `<@${userId}>`,
        Dates: `${startDate} → ${endDate}`,
        "Reviewed By": staffId && SNOWFLAKE_RE.test(staffId) ? `<@${staffId}>` : "Staff",
        ...(note ? { Note: escapeMarkdownAndLinks(note) } : {}),
        ...(dmWarning ? { Warnings: dmWarning } : {}),
      },
      isApproved ? COLORS.approved : COLORS.rejected,
    ),
  );

  await BotJobsRepo.complete(job.id, { last_error: dmWarning });
}

async function processJob(client: Client, job: BotJobRow): Promise<void> {
  try {
    switch (job.job_type) {
      case "NOTIFY_SUBMITTED":
        await handleNotifySubmitted(client, job);
        return;
      case "APPROVE_SYNC":
        await handleApproveSync(client, job);
        return;
      case "REJECT_SYNC":
        await handleRejectSync(client, job);
        return;
      case "CK_SYNC":
        await handleCkSync(client, job);
        return;
      case "OPEN_INTERVIEW":
        await handleOpenInterview(client, job);
        return;
      case "ROLE_REQUEST_NOTIFY":
        await handleRoleRequestNotify(client, job);
        return;
      case "ROLE_CHANGE_SYNC":
      case "DIRECT_ROLE_SYNC":
        await handleRoleChangeSync(client, job);
        return;
      case "DIRECT_CK_SYNC":
        await handleDirectCkSync(client, job);
        return;
      case "FORCE_ROSTER_SYNC":
        await handleForceRosterSync(client, job);
        return;
      case "DISCIPLINE_DM":
        await handleDisciplineDm(client, job);
        return;
      case "DIVISION_ROLE_SYNC":
        await handleDivisionRoleSync(client, job);
        return;
      case "ANNOUNCEMENT_POST":
        await handleAnnouncementPost(client, job);
        return;
      case "RULES_REMINDER_DM":
        await handleRulesReminderDm(client, job);
        return;
      case "LOA_NOTIFY":
        await handleLoaNotify(client, job);
        return;
      default:
        await BotJobsRepo.fail(job.id, `Unknown job_type: ${String(job.job_type)}`, false);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logError("Bot job execution failed", err, {
      jobId: job.id,
      jobType: job.job_type,
      applicationId: job.application_id,
      attempt: job.attempts,
    });
    await BotJobsRepo.fail(job.id, message, true).catch((failErr) =>
      logError("Failed to record bot job failure status", failErr, { jobId: job.id }),
    );
  }
}

async function runPollTick(client: Client): Promise<void> {
  if (isPolling || stopped) return;
  isPolling = true;

  try {
    const jobs = await BotJobsRepo.claim(MAX_CLAIM_BATCH);
    if (jobs.length === 0) return;

    logInfo("Claimed bot outbox jobs", { count: jobs.length });
    for (const job of jobs) {
      if (stopped) break;
      await processJob(client, job);
    }
  } catch (err) {
    logError("Bot job worker poll tick failed", err);
  } finally {
    isPolling = false;
  }
}

/** Starts polling Supabase bot_jobs for web portal outbox jobs. Safe to call once on ClientReady. */
export function startBotJobWorker(client: Client): void {
  if (pollTimer !== null) return;
  stopped = false;

  pollTimer = setInterval(() => {
    void runPollTick(client);
  }, config.BOT_JOB_POLL_MS);
  pollTimer.unref?.();

  logInfo("Started bot job outbox worker", { pollIntervalMs: config.BOT_JOB_POLL_MS });
  void runPollTick(client);
}

/** Stops the outbox poll interval cleanly during graceful shutdown. */
export function stopBotJobWorker(): void {
  stopped = true;
  if (pollTimer !== null) {
    clearInterval(pollTimer);
    pollTimer = null;
    logInfo("Stopped bot job outbox worker");
  }
}
