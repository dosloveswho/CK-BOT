import { ActionRowBuilder, ButtonBuilder, ButtonInteraction, ButtonStyle, MessageFlags } from "discord.js";
import { CustomIds } from "../customIds";
import { DraftsRepo } from "../db/draftsRepo";
import { formatDiscordTimestamp } from "../utils/embeds";
import { escapeMarkdownAndLinks } from "../utils/sanitize";
import { buildPersonalInfoModal } from "./applicationModals";
import { checkNoActiveApplication, safeRespondEphemeral } from "./_shared";

// In-memory guard against near-simultaneous double clicks by the same user.
// Authoritative enforcement stays in Supabase (partial unique indexes + RPC checks).
const inFlight = new Set<string>();

/**
 * Apply Now opens Step 1 immediately (un-deferred, as required by showModal).
 * If the user already has an active Step-1 draft persisted in Supabase, they
 * are shown a summary with a "Resume Step 2" button instead of losing work.
 * If they already have an open ticket or pending application, they are directed there.
 * CK Agreement acceptance is collected explicitly inside the newly created ticket
 * after Step 2 (Approve remains disabled until they accept).
 */
export async function handleApplyButton(interaction: ButtonInteraction): Promise<void> {
  const userId = interaction.user.id;

  if (inFlight.has(userId)) {
    await safeRespondEphemeral(interaction, "Your application is already being processed. Please wait a moment.");
    return;
  }

  inFlight.add(userId);
  try {
    const guild = interaction.guild;
    if (!guild) {
      await safeRespondEphemeral(interaction, "This action can only be used inside a server.");
      return;
    }

    const [activeCheck, draft] = await Promise.all([
      checkNoActiveApplication(guild, userId),
      DraftsRepo.getActiveDraft(userId),
    ]);

    if (activeCheck.blocked) {
      await safeRespondEphemeral(interaction, activeCheck.message);
      return;
    }

    if (draft && !draft.channel_id) {
      const expiresText = formatDiscordTimestamp(draft.expires_at, "R");
      const resumeRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(CustomIds.resumeStep2Button)
          .setLabel("Resume Step 2 of 2")
          .setStyle(ButtonStyle.Primary),
      );
      await interaction.reply({
        content: [
          "You already have a saved **Step 1** draft ready to continue:",
          `• **Character Name:** ${escapeMarkdownAndLinks(draft.character_name)}`,
          `• **Ages:** IC ${draft.character_age ?? "—"} / OOC ${draft.ooc_age ?? "—"}`,
          `• **Draft Expires:** ${expiresText}`,
          "",
          "Click **Resume Step 2 of 2** below to finish your application.",
        ].join("\n"),
        components: [resumeRow],
        flags: MessageFlags.Ephemeral,
        allowedMentions: { parse: [] },
      });
      return;
    }

    await interaction.showModal(buildPersonalInfoModal());
  } finally {
    inFlight.delete(userId);
  }
}
