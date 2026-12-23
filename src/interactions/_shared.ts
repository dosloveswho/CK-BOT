import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonInteraction,
  ButtonStyle,
  ChatInputCommandInteraction,
  ComponentType,
  Guild,
  GuildMember,
  Message,
  MessageCreateOptions,
  MessageEditOptions,
  MessageFlags,
  ModalBuilder,
  ModalSubmitInteraction,
  RoleSelectMenuInteraction,
  TextBasedChannel,
  TextInputBuilder,
  TextInputStyle,
} from "discord.js";
import { ApplicationsRepo } from "../db/applicationsRepo";
import { TicketsRepo } from "../db/ticketsRepo";
import { ApplicationRow, ApplicationStatus, TicketRow } from "../types";
import { CustomIds } from "../customIds";
import { PermissionHandler } from "../utils/permissions";
import { CreateTicketChannelResult } from "../utils/createTicketChannel";
import { buildApplicationSummaryEmbed, buildLogEmbed, COLORS } from "../utils/embeds";
import { logError, logInfo, logWarn, postToLogChannel } from "../utils/logger";
import { escapeMarkdownAndLinks } from "../utils/sanitize";

export const CHARACTER_NAME_MIN_LENGTH = 2;
export const CHARACTER_NAME_MAX_LENGTH = 32;
export const OOC_AGE_MIN = 16;
export const OOC_AGE_MAX = 99;
export const IC_AGE_MIN = 18;
export const IC_AGE_MAX = 99;
export const FACTION_EXPERIENCE_MIN_LENGTH = 4;
export const FACTION_EXPERIENCE_MAX_LENGTH = 1000;
export const APPLICATION_REASON_MIN_LENGTH = 15;
export const APPLICATION_REASON_MAX_LENGTH = 1000;
export const RECRUITER_MIN_LENGTH = 2;
export const RECRUITER_MAX_LENGTH = 200;
export const SERVER_EXPERIENCE_MIN_LENGTH = 2;
export const SERVER_EXPERIENCE_MAX_LENGTH = 200;
export const CHARACTER_SUITABILITY_MIN_LENGTH = 15;
export const CHARACTER_SUITABILITY_MAX_LENGTH = 1000;
export const REASON_MIN_LENGTH = 5;
export const REASON_MAX_LENGTH = 500;
export const CHANNEL_DELETE_DELAY_MS = 10_000;

export const DISCORD_ERROR_UNKNOWN_CHANNEL = 10003;
export const DISCORD_ERROR_UNKNOWN_MEMBER = 10007;
export const DISCORD_ERROR_UNKNOWN_MESSAGE = 10008;
export const DISCORD_ERROR_CANNOT_DM = 50007;

const SUMMARY_SCAN_LIMIT = 50;

export type SupportedInteraction =
  | ButtonInteraction
  | ChatInputCommandInteraction
  | ModalSubmitInteraction
  | RoleSelectMenuInteraction;

export type SendableGuildChannel = TextBasedChannel & {
  send: (options: string | MessageCreateOptions) => Promise<Message>;
};

export function extractDiscordErrorCode(err: unknown): number | undefined {
  if (typeof err === "object" && err !== null && "code" in err) {
    const code = (err as { code?: unknown }).code;
    if (typeof code === "number") return code;
  }
  return undefined;
}

export function isGuildTextSendable(channel: unknown): channel is SendableGuildChannel {
  if (typeof channel !== "object" || channel === null) return false;
  const candidate = channel as Partial<TextBasedChannel> & { send?: unknown };
  return (
    typeof candidate.isTextBased === "function" &&
    candidate.isTextBased() &&
    typeof candidate.isDMBased === "function" &&
    !candidate.isDMBased() &&
    typeof candidate.send === "function"
  );
}

/** Sends an ephemeral message regardless of whether the interaction has already been deferred or replied to. */
export async function safeRespondEphemeral(
  interaction: SupportedInteraction,
  content: string,
  components?: ActionRowBuilder<ButtonBuilder>[],
): Promise<void> {
  try {
    if (interaction.deferred && !interaction.replied) {
      await interaction.editReply({
        content,
        components: components ?? [],
        allowedMentions: { parse: [] },
      });
    } else if (interaction.replied) {
      await interaction.followUp({
        content,
        components,
        flags: MessageFlags.Ephemeral,
        allowedMentions: { parse: [] },
      });
    } else {
      await interaction.reply({
        content,
        components,
        flags: MessageFlags.Ephemeral,
        allowedMentions: { parse: [] },
      });
    }
  } catch (err) {
    logWarn("Failed to send ephemeral interaction response", {
      interactionId: interaction.id,
      code: extractDiscordErrorCode(err) ?? "unknown",
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/** Builds the status-aware action row for an application summary message. */
export function buildApplicationReviewActionRow(app: ApplicationRow): ActionRowBuilder<ButtonBuilder> {
  const closeButton = new ButtonBuilder()
    .setCustomId(CustomIds.closeButton)
    .setLabel("Close Ticket")
    .setStyle(ButtonStyle.Secondary);

  if (app.status === "PENDING") {
    return new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(CustomIds.approveButton)
        .setLabel("Approve Application")
        .setStyle(ButtonStyle.Success)
        .setDisabled(!app.agreement_accepted),
      new ButtonBuilder()
        .setCustomId(CustomIds.rejectButton)
        .setLabel("Reject Application")
        .setStyle(ButtonStyle.Danger),
      closeButton,
    );
  }

  if (app.status === "APPROVED") {
    return new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(CustomIds.ckButton)
        .setLabel("CK Member")
        .setStyle(ButtonStyle.Danger),
      closeButton,
    );
  }

  return new ActionRowBuilder<ButtonBuilder>().addComponents(closeButton);
}

/** Builds the complete summary embed + action row payload for an application ticket message. */
export function buildApplicationReviewMessage(app: ApplicationRow): MessageCreateOptions & MessageEditOptions {
  return {
    embeds: [buildApplicationSummaryEmbed(app)],
    components: [buildApplicationReviewActionRow(app)],
    allowedMentions: { parse: [] },
  };
}

/** Shared builder for staff reason modals (Reject and CK). */
export function buildReasonModal(
  customId: string,
  title: string,
  fieldId: string,
  label: string,
  placeholder: string,
): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(customId)
    .setTitle(title)
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId(fieldId)
          .setLabel(label)
          .setStyle(TextInputStyle.Paragraph)
          .setMinLength(REASON_MIN_LENGTH)
          .setMaxLength(REASON_MAX_LENGTH)
          .setPlaceholder(placeholder)
          .setRequired(true),
      ),
    );
}

export type ActiveApplicationCheckResult =
  | { blocked: false }
  | { blocked: true; message: string; ticket: TicketRow | null; application: ApplicationRow | null };

/**
 * Checks whether a user already has an active ticket or PENDING application.
 * Safely self-heals a ticket whose Discord channel returns 10003 (Unknown Channel),
 * while failing closed on transient Discord errors.
 */
export async function checkNoActiveApplication(guild: Guild, userId: string): Promise<ActiveApplicationCheckResult> {
  let [existingTicket, existingApplication] = await Promise.all([
    TicketsRepo.findActiveByApplicant(userId),
    ApplicationsRepo.findActiveByUser(userId),
  ]);

  if (existingTicket) {
    let channelExists = true;
    try {
      const fetched = await guild.channels.fetch(existingTicket.channel_id);
      if (!fetched) channelExists = false;
    } catch (err) {
      const code = extractDiscordErrorCode(err);
      if (code === DISCORD_ERROR_UNKNOWN_CHANNEL) {
        channelExists = false;
      } else {
        logWarn("Transient error verifying existing ticket channel; failing closed", {
          userId,
          channelId: existingTicket.channel_id,
          code: code ?? "unknown",
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    if (!channelExists) {
      const missingTicket = existingTicket;
      logInfo("Found active ticket with missing Discord channel; marking orphaned", {
        userId,
        ticketId: missingTicket.id,
        channelId: missingTicket.channel_id,
      });

      try {
        const orphaned = await TicketsRepo.markOrphanedByChannel(
          missingTicket.channel_id,
          "Ticket channel was deleted outside the bot.",
          "system:channel-deleted",
        );
        if (orphaned) {
          await postToLogChannel(
            guild.client,
            buildLogEmbed(
              "Orphaned Ticket Auto-Closed",
              {
                Applicant: `<@${userId}>`,
                "Ticket ID": missingTicket.id,
                "Deleted Channel ID": missingTicket.channel_id,
                "Application ID": missingTicket.application_id ?? "—",
                Reason: "Channel missing when applicant started a new application",
              },
              COLORS.orphaned,
            ),
          );
        }
        existingTicket = null;
        existingApplication = await ApplicationsRepo.findActiveByUser(userId);
      } catch (err) {
        logError("Failed to mark missing-channel ticket as orphaned", err, {
          userId,
          channelId: missingTicket.channel_id,
        });
      }
    }
  }

  if (existingTicket) {
    const message =
      existingTicket.status === "CLOSING"
        ? `Your previous ticket in <#${existingTicket.channel_id}> is currently closing. Please wait a moment and try again.`
        : `You already have an ongoing application in <#${existingTicket.channel_id}>. Please continue there.`;
    return { blocked: true, message, ticket: existingTicket, application: existingApplication };
  }

  if (existingApplication) {
    logWarn("Found PENDING application with no active ticket row", {
      userId,
      applicationId: existingApplication.id,
    });
    return {
      blocked: true,
      message: "You already have a pending application record, but no open ticket was found. Please contact staff for assistance.",
      ticket: null,
      application: existingApplication,
    };
  }

  return { blocked: false };
}

export type StaffContextResult =
  | { ok: true; ticket: TicketRow; application: ApplicationRow | null; member: GuildMember }
  | { ok: false; reason: string };

export interface LoadStaffContextOptions {
  requireOpenTicket?: boolean;
  requireApplication?: boolean;
  expectedApplicationId?: string;
  allowedStatuses?: readonly ApplicationStatus[];
  wrongStatusMessage?: (status: ApplicationStatus) => string;
}

/**
 * Shared loader + server-side authorization guard for all staff ticket/application interactions.
 */
export async function loadAuthorizedStaffContext(
  guild: Guild,
  actingUserId: string,
  channelId: string,
  options: LoadStaffContextOptions = {},
): Promise<StaffContextResult> {
  const ticket = await TicketsRepo.getByChannelId(channelId);
  const permCheck = await PermissionHandler.validateStaffAction(guild, actingUserId, ticket, {
    requireOpenTicket: options.requireOpenTicket,
  });
  if (!permCheck.allowed) {
    return { ok: false, reason: permCheck.reason };
  }

  const validTicket = ticket!;
  if (options.expectedApplicationId && validTicket.application_id !== options.expectedApplicationId) {
    return {
      ok: false,
      reason: "This control belongs to an outdated application record. Please use the latest message in this ticket.",
    };
  }

  const shouldLoadApp = options.requireApplication !== false || options.allowedStatuses !== undefined;
  const application = shouldLoadApp && validTicket.application_id ? await ApplicationsRepo.getById(validTicket.application_id) : null;

  if (options.requireApplication !== false && !application) {
    return { ok: false, reason: "Application record not found." };
  }

  if (options.allowedStatuses && application && !options.allowedStatuses.includes(application.status)) {
    const msg = options.wrongStatusMessage
      ? options.wrongStatusMessage(application.status)
      : `This application is currently ${application.status}.`;
    return { ok: false, reason: msg };
  }

  return { ok: true, ticket: validTicket, application, member: permCheck.member };
}

export async function editMessageByIdSafe(
  channel: TextBasedChannel | null | undefined,
  messageId: string,
  payload: MessageEditOptions,
  errorLabel: string,
): Promise<boolean> {
  if (!channel || !("messages" in channel)) return false;
  try {
    const msg = await channel.messages.fetch(messageId);
    await msg.edit(payload);
    return true;
  } catch (err) {
    const code = extractDiscordErrorCode(err);
    if (code !== DISCORD_ERROR_UNKNOWN_MESSAGE) {
      logWarn(errorLabel, {
        messageId,
        code: code ?? "unknown",
        error: err instanceof Error ? err.message : String(err),
      });
    }
    return false;
  }
}

/**
 * Finds the bot's application summary message in a ticket channel (matching the footer Application ID)
 * and updates it in place. Optionally posts a fresh summary message if none was found in recent history.
 */
export async function findAndUpdateSummaryMessage(
  channel: SendableGuildChannel,
  botUserId: string,
  app: ApplicationRow,
  options: { postIfMissing?: boolean } = {},
): Promise<boolean> {
  const footerMarker = `Application ID: ${app.id}`;
  const payload = buildApplicationReviewMessage(app);

  try {
    const recent = await channel.messages.fetch({ limit: SUMMARY_SCAN_LIMIT });
    for (const msg of recent.values()) {
      if (msg.author.id !== botUserId) continue;
      const matchesFooter = msg.embeds.some((embed) => embed.footer?.text?.includes(footerMarker));
      if (matchesFooter) {
        await msg.edit(payload);
        return true;
      }
    }
  } catch (err) {
    logWarn("Failed to scan recent messages for application summary embed", {
      applicationId: app.id,
      code: extractDiscordErrorCode(err) ?? "unknown",
      error: err instanceof Error ? err.message : String(err),
    });
  }

  if (options.postIfMissing) {
    try {
      await channel.send(payload);
      return true;
    } catch (err) {
      logError("Failed to post fallback application summary message", err, { applicationId: app.id });
    }
  }
  return false;
}

/** Disables specific button customIds on a message in place while preserving unrelated components. */
export async function disableButtonsOnMessage(message: Message, customIds: ReadonlySet<string>): Promise<void> {
  try {
    let changed = false;
    const updatedRows = message.components.map((row) => {
      if (row.type !== ComponentType.ActionRow) {
        return row;
      }
      const builders = row.components.map((component) => {
        if (component.type === ComponentType.Button) {
          const builder = ButtonBuilder.from(component);
          if (component.customId && customIds.has(component.customId) && !component.disabled) {
            builder.setDisabled(true);
            changed = true;
          }
          return builder;
        }
        return component;
      });
      return new ActionRowBuilder<ButtonBuilder>().addComponents(builders as ButtonBuilder[]);
    });

    if (changed) {
      await message.edit({ components: updatedRows as ActionRowBuilder<ButtonBuilder>[] });
    }
  } catch (err) {
    const code = extractDiscordErrorCode(err);
    if (code !== DISCORD_ERROR_UNKNOWN_MESSAGE) {
      logWarn("Failed to disable buttons on message", {
        messageId: message.id,
        code: code ?? "unknown",
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}

export type FetchTargetMemberResult =
  | { status: "found"; member: GuildMember }
  | { status: "not_found" }
  | { status: "error"; code?: number };

export async function fetchTargetMemberDetailed(guild: Guild, userId: string): Promise<FetchTargetMemberResult> {
  try {
    const member = await guild.members.fetch({ user: userId, force: true });
    return { status: "found", member };
  } catch (err) {
    const code = extractDiscordErrorCode(err);
    if (code === DISCORD_ERROR_UNKNOWN_MEMBER) {
      return { status: "not_found" };
    }
    logWarn("Transient error fetching target guild member", {
      guildId: guild.id,
      userId,
      code: code ?? "unknown",
      error: err instanceof Error ? err.message : String(err),
    });
    return { status: "error", code };
  }
}

export interface DmOutcomeResult {
  dmSent: boolean;
  dmDisabled: boolean;
  errorCode?: number;
}

export async function sendMemberDmSafe(member: GuildMember, content: string): Promise<DmOutcomeResult> {
  try {
    await member.send({ content, allowedMentions: { parse: [] } });
    return { dmSent: true, dmDisabled: false };
  } catch (err) {
    const code = extractDiscordErrorCode(err);
    const dmDisabled = code === DISCORD_ERROR_CANNOT_DM;
    if (!dmDisabled) {
      logWarn("Failed to DM applicant", {
        userId: member.id,
        code: code ?? "unknown",
        error: err instanceof Error ? err.message : String(err),
      });
    }
    return { dmSent: false, dmDisabled, errorCode: code };
  }
}

export function formatTicketCreationError(reason: Extract<CreateTicketChannelResult, { ok: false }>["reason"]): string {
  switch (reason) {
    case "category_misconfigured":
      return "The ticket category is not configured correctly. Staff have been alerted — please contact an administrator.";
    case "category_full":
      return "Applications are temporarily paused because our ticket category is full. Staff have been alerted — please try again later.";
    case "missing_permissions":
      return "I am missing required permissions to create a ticket channel. Staff have been alerted — please contact an administrator.";
    case "staff_roles_misconfigured":
      return "Staff ticket roles are not configured properly. Staff have been alerted — please contact an administrator.";
    default:
      return "I couldn't create a ticket channel right now. Staff have been alerted — please try again later.";
  }
}

export function safeLabelText(value: string | null | undefined, fallback = "—"): string {
  if (!value) return fallback;
  return escapeMarkdownAndLinks(value);
}
