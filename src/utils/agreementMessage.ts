import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, MessageCreateOptions, TextChannel } from "discord.js";
import { config } from "../config";
import { CustomIds } from "../customIds";
import { buildCkAgreementEmbed } from "./embeds";
import { logWarn } from "./logger";

export interface BuildAgreementMessageOptions {
  includeButtons?: boolean;
}

/**
 * The CK agreement prompt (embed + optional Agree/Decline buttons). Shared by
 * the ticket-creation flow and /resend so both always post consistent text.
 */
export function buildAgreementMessage(
  applicantId: string,
  options: BuildAgreementMessageOptions = {},
): MessageCreateOptions {
  const includeButtons = options.includeButtons ?? true;
  const message: MessageCreateOptions = {
    content: `<@${applicantId}>`,
    allowedMentions: { users: [applicantId] },
    embeds: [buildCkAgreementEmbed(config.AGREEMENT_VERSION)],
  };

  if (includeButtons) {
    message.components = [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(CustomIds.agreeButton).setLabel("Agree and Continue").setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(CustomIds.declineButton).setLabel("Decline Agreement").setStyle(ButtonStyle.Danger),
      ),
    ];
  }

  return message;
}

/** How many recent messages to scan when looking for older copies of the agreement prompt. */
const SCAN_LIMIT = 50;
const DISCORD_UNKNOWN_MESSAGE_CODE = 10008;

function isUnknownMessageOrNotFound(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const code = "code" in err ? (err as { code?: unknown }).code : undefined;
  const status = "status" in err ? (err as { status?: unknown }).status : undefined;
  return code === DISCORD_UNKNOWN_MESSAGE_CODE || status === 404;
}

/**
 * Disables (rather than deletes) Agree/Decline buttons on earlier copies of
 * the agreement prompt posted by this bot, preserving audit clarity while
 * preventing applicants from clicking superseded buttons.
 */
export async function clearStaleAgreementButtons(channel: TextChannel, botUserId: string, keepMessageId: string): Promise<void> {
  try {
    const recent = await channel.messages.fetch({ limit: SCAN_LIMIT });

    for (const message of recent.values()) {
      if (message.id === keepMessageId || message.author.id !== botUserId) continue;

      let changed = false;
      const updatedRows: ActionRowBuilder<ButtonBuilder>[] = [];

      for (const row of message.components) {
        if (row.type !== ComponentType.ActionRow) continue;

        const hasAgreementButton = row.components.some(
          (component) =>
            component.type === ComponentType.Button &&
            (component.customId === CustomIds.agreeButton || component.customId === CustomIds.declineButton),
        );
        if (!hasAgreementButton) continue;

        const nextRow = new ActionRowBuilder<ButtonBuilder>();
        for (const component of row.components) {
          if (component.type !== ComponentType.Button) continue;
          const builder = ButtonBuilder.from(component);
          const isAgreementButton =
            component.customId === CustomIds.agreeButton || component.customId === CustomIds.declineButton;
          if (isAgreementButton && !component.disabled) {
            builder.setDisabled(true);
            changed = true;
          }
          nextRow.addComponents(builder);
        }
        updatedRows.push(nextRow);
      }

      if (changed) {
        await message.edit({ components: updatedRows }).catch((err) => {
          if (!isUnknownMessageOrNotFound(err)) {
            logWarn("Failed to disable stale agreement buttons on message", {
              channelId: channel.id,
              messageId: message.id,
              code: typeof err === "object" && err !== null && "code" in err ? (err as { code?: unknown }).code : undefined,
              message: err instanceof Error ? err.message : String(err),
            });
          }
        });
      }
    }
  } catch (err) {
    if (!isUnknownMessageOrNotFound(err)) {
      logWarn("Failed to scan recent messages to disable stale agreement buttons", {
        channelId: channel.id,
        code: typeof err === "object" && err !== null && "code" in err ? (err as { code?: unknown }).code : undefined,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }
}
