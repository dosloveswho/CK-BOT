import { ChatInputCommandInteraction, SlashCommandBuilder } from "discord.js";
import { handleCloseCommand } from "../interactions/closeTicket";

export const data = new SlashCommandBuilder()
  .setName("close")
  .setDescription("Close this application ticket (staff only).")
  .setDMPermission(false);

/**
 * No setDefaultMemberPermissions restriction here: "staff" in this bot means
 * holding VERIFIED_ROLE_ID, a server-specific role rather than a Discord
 * permission bit, so it can't be expressed at the command-permissions level.
 * handleCloseCommand re-validates that server-side immediately, exactly like
 * every other staff action in this bot (see PermissionHandler.validateStaffAction).
 */
export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await handleCloseCommand(interaction);
}
