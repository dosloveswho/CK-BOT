import { ChatInputCommandInteraction, InteractionContextType, SlashCommandBuilder } from "discord.js";

export const data = new SlashCommandBuilder()
  .setName("resend")
  .setDescription("Resend missing agreement/form buttons in this ticket (staff-only to reopen declined).")
  .setContexts(InteractionContextType.Guild);

/**
 * No setDefaultMemberPermissions restriction: the applicant may run this in
 * their own open ticket to recover missing agreement or Step 2 buttons, while
 * staff holding VERIFIED_ROLE_ID or (when configured) STAFF_ROLE_ID_2 may run
 * it on the applicant's behalf — including reopening a DECLINED application.
 * handleResendCommand re-validates access server-side.
 */
export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const { handleResendCommand } = await import("../interactions/resend");
  await handleResendCommand(interaction);
}
