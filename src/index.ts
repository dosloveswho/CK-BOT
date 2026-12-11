import { Client, GatewayIntentBits, Partials } from "discord.js";
import { config } from "./config";
import { routeInteraction } from "./handlers/interactionRouter";
import { verifyOpenTicketsOnStartup } from "./handlers/restoreTickets";
import { logError, logInfo } from "./utils/logger";

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
  partials: [Partials.Channel, Partials.Message],
});

client.once("ready", async (readyClient) => {
  logInfo(`Logged in as ${readyClient.user.tag}`);
  await verifyOpenTicketsOnStartup(readyClient);
});

client.on("interactionCreate", (interaction) => {
  void routeInteraction(interaction);
});

client.on("error", (err) => logError("Discord client error", err));
process.on("unhandledRejection", (reason) => logError("Unhandled promise rejection", reason));

client.login(config.DISCORD_TOKEN).catch((err) => {
  logError("Failed to log in to Discord", err);
  process.exit(1);
});
