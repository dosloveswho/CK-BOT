import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, MessageCreateOptions, TextChannel } from "discord.js";
import { config } from "../config";
import { CustomIds } from "../customIds";
import { buildCkAgreementEmbed } from "./embeds";

/**
 * The CK agreement prompt (embed + Agree/Decline buttons). Shared by the
 * ticket-creation flow and /resend so both always post exactly the same thing.
 */
export function buildAgreementMessage(applicantId: string): MessageCreateOptions {
  return {
    content: `<@${applicantId}>`,
    embeds: [buildCkAgreementEmbed(config.AGREEMENT_VERSION)],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(CustomIds.agreeButton).setLabel("Agree and Continue").setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(CustomIds.declineButton).setLabel("Decline Agreement").setStyle(ButtonStyle.Danger),
      ),
    ],
  };
}

/** How many recent messages to scan when looking for older copies of the agreement prompt. */
const SCAN_LIMIT = 50;

/**
 * Removes the Agree/Decline buttons from any earlier copies of the agreement
 * message the bot posted in this channel, so /resend never leaves several
 * live copies of the same buttons lying around. Best-effort: scans only the
 * most recent messages, and never throws.
 */
export async function clearStaleAgreementButtons(channel: TextChannel, botUserId: string, keepMessageId: string): Promise<void> {
  try {
    const recent = await channel.messages.fetch({ limit: SCAN_LIMIT });

    for (const message of recent.values()) {
      if (message.id === keepMessageId || message.author.id !== botUserId) continue;

      const hasAgreementButtons = message.components.some(
        (row) =>
          row.type === ComponentType.ActionRow &&
          row.components.some(
            (component) =>
              component.type === ComponentType.Button &&
              (component.customId === CustomIds.agreeButton || component.customId === CustomIds.declineButton),
          ),
      );

      if (hasAgreementButtons) {
        await message.edit({ components: [] }).catch(() => undefined);
      }
    }
  } catch {
    // Cleanup is cosmetic; the fresh message has already been sent.
  }
}
