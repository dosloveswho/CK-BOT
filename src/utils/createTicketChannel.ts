import { ChannelType, Guild, GuildMember, OverwriteType, PermissionFlagsBits, TextChannel, User } from "discord.js";
import { config } from "../config";
import { buildApplicationChannelName } from "./channelNaming";
import { buildLogEmbed, COLORS } from "./embeds";
import { logError, postToLogChannel } from "./logger";

const MAX_CATEGORY_CHANNELS = 50;
const DISCORD_MAX_CHANNELS_CODE = 30013;

const REQUIRED_BOT_CATEGORY_PERMS = [
  PermissionFlagsBits.ManageChannels,
  PermissionFlagsBits.ManageRoles,
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.EmbedLinks,
  PermissionFlagsBits.AttachFiles,
] as const;

export type CreateTicketChannelResult =
  | { ok: true; channel: TextChannel }
  | {
      ok: false;
      reason:
        | "category_misconfigured"
        | "category_full"
        | "missing_permissions"
        | "staff_roles_misconfigured"
        | "create_failed";
    };

export interface CreateTicketChannelOptions {
  applicationId?: string;
}

function isCategoryFullError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const code = "code" in err ? (err as { code?: unknown }).code : undefined;
  if (code === DISCORD_MAX_CHANNELS_CODE) return true;
  const message = err instanceof Error ? err.message : "";
  return /maximum number of channels/i.test(message);
}

/**
 * Creates a private ticket channel for an applicant after preflight checks for
 * the bot member, category type, 50-channel cap, bot permissions, and staff
 * role existence. Alerts APPLICATION_LOG_CHANNEL_ID on configuration or runtime failure.
 */
export async function createTicketChannel(
  guild: Guild,
  applicant: User,
  ticketNumber: number,
  options: CreateTicketChannelOptions = {},
): Promise<CreateTicketChannelResult> {
  let botMember: GuildMember;
  try {
    botMember = await guild.members.fetchMe();
  } catch (err) {
    logError("Failed to fetch bot guild member before creating ticket channel", err, { guildId: guild.id });
    await postToLogChannel(
      guild.client,
      buildLogEmbed(
        "Ticket Channel Creation FAILED",
        {
          Reason: "Could not fetch bot guild member.",
          Applicant: `<@${applicant.id}>`,
        },
        COLORS.rejected,
      ),
    );
    return { ok: false, reason: "create_failed" };
  }

  const category = await guild.channels.fetch(config.TICKET_CATEGORY_ID).catch(() => null);
  if (!category || category.type !== ChannelType.GuildCategory) {
    logError("TICKET_CATEGORY_ID does not resolve to a valid category channel", undefined, {
      categoryId: config.TICKET_CATEGORY_ID,
      guildId: guild.id,
    });
    await postToLogChannel(
      guild.client,
      buildLogEmbed(
        "Ticket Configuration ERROR",
        {
          Issue: "TICKET_CATEGORY_ID does not resolve to a valid category channel.",
          "Category ID": config.TICKET_CATEGORY_ID,
        },
        COLORS.rejected,
      ),
    );
    return { ok: false, reason: "category_misconfigured" };
  }

  if (category.children.cache.size >= MAX_CATEGORY_CHANNELS) {
    logError("TICKET_CATEGORY_ID has reached Discord's 50-channel limit", undefined, {
      categoryId: category.id,
      childCount: category.children.cache.size,
    });
    await postToLogChannel(
      guild.client,
      buildLogEmbed(
        "Ticket Category FULL (50/50)",
        {
          Category: `${category.name} (${category.id})`,
          "Action Needed": "Close/delete inactive tickets or configure a new ticket category.",
          Applicant: `<@${applicant.id}>`,
        },
        COLORS.rejected,
      ),
    );
    return { ok: false, reason: "category_full" };
  }

  const botPerms = category.permissionsFor(botMember);
  const missingPerms = botPerms
    ? botPerms.missing(REQUIRED_BOT_CATEGORY_PERMS)
    : ["ManageChannels", "ManageRoles", "ViewChannel", "SendMessages", "EmbedLinks", "AttachFiles"];

  if (missingPerms.length > 0) {
    logError("Bot is missing required permissions in TICKET_CATEGORY_ID", undefined, {
      categoryId: category.id,
      missingPerms,
    });
    await postToLogChannel(
      guild.client,
      buildLogEmbed(
        "Ticket Bot Permissions Missing",
        {
          Category: `${category.name} (${category.id})`,
          "Missing Permissions": missingPerms.join(", "),
        },
        COLORS.rejected,
      ),
    );
    return { ok: false, reason: "missing_permissions" };
  }

  const staffRoleIds = Array.from(
    new Set([config.VERIFIED_ROLE_ID, config.STAFF_ROLE_ID_2].filter((id): id is string => Boolean(id))),
  );
  const missingRoleIds: string[] = [];
  for (const roleId of staffRoleIds) {
    const role = guild.roles.cache.get(roleId) ?? (await guild.roles.fetch(roleId).catch(() => null));
    if (!role) {
      missingRoleIds.push(roleId);
    }
  }

  if (missingRoleIds.length > 0) {
    logError("Configured staff role(s) do not exist in guild", undefined, {
      guildId: guild.id,
      missingRoleIds,
    });
    await postToLogChannel(
      guild.client,
      buildLogEmbed(
        "Ticket Staff Role Configuration ERROR",
        {
          Issue: "One or more configured staff roles could not be found in this server.",
          "Missing Role IDs": missingRoleIds.join(", "),
        },
        COLORS.rejected,
      ),
    );
    return { ok: false, reason: "staff_roles_misconfigured" };
  }

  const channelName = buildApplicationChannelName(applicant.username, ticketNumber);
  const paddedTicket = String(Math.max(0, Math.trunc(ticketNumber))).padStart(4, "0");
  const topic = options.applicationId
    ? `Ticket #${paddedTicket} | Applicant: ${applicant.id} | Application: ${options.applicationId}`
    : `Ticket #${paddedTicket} | Applicant: ${applicant.id}`;

  const staffRoleOverwrites = staffRoleIds.map((id) => ({
    id,
    allow: [
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.SendMessages,
      PermissionFlagsBits.ReadMessageHistory,
      PermissionFlagsBits.ManageMessages,
      PermissionFlagsBits.AttachFiles,
      PermissionFlagsBits.EmbedLinks,
    ],
    type: OverwriteType.Role as const,
  }));

  try {
    const channel = await guild.channels.create({
      name: channelName,
      type: ChannelType.GuildText,
      parent: category.id,
      topic,
      permissionOverwrites: [
        {
          id: guild.roles.everyone.id,
          deny: [PermissionFlagsBits.ViewChannel],
          type: OverwriteType.Role,
        },
        {
          id: applicant.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.AttachFiles,
            PermissionFlagsBits.EmbedLinks,
          ],
          deny: [PermissionFlagsBits.MentionEveryone, PermissionFlagsBits.CreateInstantInvite],
          type: OverwriteType.Member,
        },
        ...staffRoleOverwrites,
        {
          id: botMember.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.ManageChannels,
            PermissionFlagsBits.ManageMessages,
            PermissionFlagsBits.AttachFiles,
            PermissionFlagsBits.EmbedLinks,
          ],
          type: OverwriteType.Member,
        },
      ],
    });
    return { ok: true, channel };
  } catch (err) {
    if (isCategoryFullError(err)) {
      logError("Discord rejected channel creation because category is full", err, { categoryId: category.id });
      await postToLogChannel(
        guild.client,
        buildLogEmbed(
          "Ticket Category FULL",
          {
            Category: `${category.name} (${category.id})`,
            Applicant: `<@${applicant.id}>`,
          },
          COLORS.rejected,
        ),
      );
      return { ok: false, reason: "category_full" };
    }

    logError("Failed to create ticket channel", err, {
      guildId: guild.id,
      categoryId: category.id,
      userId: applicant.id,
      ticketNumber,
    });
    await postToLogChannel(
      guild.client,
      buildLogEmbed(
        "Ticket Channel Creation FAILED",
        {
          Category: `${category.name} (${category.id})`,
          Applicant: `<@${applicant.id}>`,
          "Ticket #": paddedTicket,
        },
        COLORS.rejected,
      ),
    );
    return { ok: false, reason: "create_failed" };
  }
}
