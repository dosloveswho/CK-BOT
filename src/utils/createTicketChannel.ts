import { ChannelType, Guild, OverwriteType, PermissionFlagsBits, TextChannel, User } from "discord.js";
import { config } from "../config";
import { buildApplicationChannelName } from "./channelNaming";
import { logError } from "./logger";

export type CreateTicketChannelResult =
  | { ok: true; channel: TextChannel }
  | { ok: false; reason: "category_misconfigured" | "create_failed" };

/**
 * Creates the private ticket channel for an applicant, with the same
 * permission overwrites regardless of where in the flow it's called from
 * (originally only from the Apply button; now also from the step-1 modal
 * submission, since the form is shown before the ticket exists).
 */
export async function createTicketChannel(guild: Guild, applicant: User): Promise<CreateTicketChannelResult> {
  const category = await guild.channels.fetch(config.TICKET_CATEGORY_ID).catch(() => null);
  if (!category || category.type !== ChannelType.GuildCategory) {
    logError("TICKET_CATEGORY_ID does not resolve to a valid category channel");
    return { ok: false, reason: "category_misconfigured" };
  }

  const channelName = buildApplicationChannelName(applicant.username);

  const staffRoleOverwrites = [config.VERIFIED_ROLE_ID, config.STAFF_ROLE_ID_2]
    .filter((id): id is string => !!id)
    .map((id) => ({
      id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.ManageMessages,
      ],
      type: OverwriteType.Role as const,
    }));

  try {
    const channel = await guild.channels.create({
      name: channelName,
      type: ChannelType.GuildText,
      parent: category.id,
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
          type: OverwriteType.Member,
        },
        ...staffRoleOverwrites,
        {
          id: guild.members.me!.id,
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
    logError("Failed to create ticket channel", err);
    return { ok: false, reason: "create_failed" };
  }
}
