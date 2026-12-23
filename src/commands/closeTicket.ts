import { ChatInputCommandInteraction, InteractionContextType, SlashCommandBuilder } from "discord.js";

export const data = new SlashCommandBuilder()
  .setName("close")
  .setDescription("Close this application ticket (staff roles only).")
  .setContexts(InteractionContextType.Guild);

/**
 * No setDefaultMemberPermissions restriction: "staff" means holding either
 * VERIFIED_ROLE_ID or (when configured) STAFF_ROLE_ID_2, which are
 * server-specific roles rather than a Discord permission bit.
 * handleCloseTicketCommand re-validates that server-side immediately via
 * PermissionHandler.validateStaffAction.
 */
export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const { handleCloseTicketCommand } = await import("../interactions/closeTicket");
  await handleCloseTicketCommand(interaction);
}
