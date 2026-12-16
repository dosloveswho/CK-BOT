import { ChatInputCommandInteraction, SlashCommandBuilder } from "discord.js";
import { handleResendCommand } from "../interactions/resend";

export const data = new SlashCommandBuilder()
  .setName("resend")
  .setDescription("Resend the Agree and Continue button in this application ticket if it disappeared.")
  .setDMPermission(false);

/**
 * No setDefaultMemberPermissions restriction: the applicant has to be able to
 * run this in their own ticket, and staff is defined by VERIFIED_ROLE_ID
 * rather than a Discord permission bit. handleResendCommand re-validates who
 * is allowed server-side (applicant, or verified-role staff).
 */
export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  await handleResendCommand(interaction);
}
