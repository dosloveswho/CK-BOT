import { REST, Routes } from "discord.js";
import { config } from "./config";
import * as setupTicket from "./commands/setupTicket";
import * as closeTicket from "./commands/closeTicket";
import * as resend from "./commands/resend";

async function main() {
  const rest = new REST({ version: "10" }).setToken(config.DISCORD_TOKEN);
  const body = [setupTicket.data.toJSON(), closeTicket.data.toJSON(), resend.data.toJSON()];

  // Guild-scoped registration: instant propagation, ideal while iterating.
  // Switch to Routes.applicationCommands(config.DISCORD_CLIENT_ID) for global commands later.
  await rest.put(Routes.applicationGuildCommands(config.DISCORD_CLIENT_ID, config.DISCORD_GUILD_ID), { body });

  // eslint-disable-next-line no-console
  console.log(`Registered ${body.length} slash command(s) to guild ${config.DISCORD_GUILD_ID}.`);
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error("Failed to register slash commands:", err);
  process.exit(1);
});
