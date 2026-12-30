import {
  ChatInputCommandInteraction,
  InteractionContextType,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";

export const data = new SlashCommandBuilder()
  .setName("export_roles")
  .setDescription("Export member roles as userId JSON (admin only, ephemeral).")
  .addStringOption((option) =>
    option
      .setName("source")
      .setDescription("Which server to export from (defaults to secondary).")
      .setRequired(false)
      .addChoices(
        { name: "Secondary server", value: "mirror" },
        { name: "Primary server", value: "primary" },
      ),
  )
  .addBooleanOption((option) =>
    option
      .setName("include_display_only")
      .setDescription("Include DISPLAY_ONLY_ROLE_IDS (note: Bulk Update skips display-only roles).")
      .setRequired(false),
  )
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .setContexts(InteractionContextType.Guild);

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const { handleExportRolesCommand } = await import("../handlers/exportRolesCommand");
  await handleExportRolesCommand(interaction);
}
