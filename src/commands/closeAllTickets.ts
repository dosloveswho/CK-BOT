import {
  ChatInputCommandInteraction,
  InteractionContextType,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";

export const data = new SlashCommandBuilder()
  .setName("close_all")
  .setDescription("Bulk-close open application tickets and archive transcripts (administrators only).")
  .addStringOption((option) =>
    option
      .setName("scope")
      .setDescription("Which open tickets to close (defaults to decided tickets only).")
      .setRequired(false)
      .addChoices(
        { name: "Decided only (Approved / Rejected / CK / Declined)", value: "decided" },
        { name: "ALL open tickets (including Pending)", value: "all" },
      ),
  )
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .setContexts(InteractionContextType.Guild);

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const { handleCloseAllCommand } = await import("../interactions/closeTicket");
  await handleCloseAllCommand(interaction);
}
