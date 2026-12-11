import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChatInputCommandInteraction,
  PermissionFlagsBits,
  SlashCommandBuilder,
  TextChannel,
} from "discord.js";
import { buildPanelEmbed } from "../utils/embeds";
import { CustomIds } from "../customIds";

export const data = new SlashCommandBuilder()
  .setName("setup_ticket")
  .setDescription("Deploy or update the faction membership application panel in this channel.")
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .setDMPermission(false);

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  // Defense in depth: even though setDefaultMemberPermissions restricts this at
  // the Discord UI level, server owners can override command permissions, so we
  // re-check Administrator server-side too.
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
    await interaction.reply({ content: "Only administrators can deploy the application panel.", ephemeral: true });
    return;
  }

  const channel = interaction.channel;
  if (!channel || !(channel instanceof TextChannel)) {
    await interaction.reply({ content: "This command must be used in a text channel.", ephemeral: true });
    return;
  }

  await channel.send({
    embeds: [buildPanelEmbed()],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(CustomIds.applyButton).setLabel("Apply Now").setStyle(ButtonStyle.Primary),
      ),
    ],
  });

  await interaction.reply({ content: "Application panel deployed.", ephemeral: true });
}
