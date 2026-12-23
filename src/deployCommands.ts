import "dotenv/config";
import { REST, Routes } from "discord.js";
import { z } from "zod";
import { commands } from "./commands/registry";
import { SNOWFLAKE_RE } from "./customIds";

const deployEnvSchema = z.object({
  DISCORD_TOKEN: z.string().trim().min(1, "DISCORD_TOKEN is required"),
  DISCORD_CLIENT_ID: z.string().trim().regex(SNOWFLAKE_RE, "DISCORD_CLIENT_ID must be a valid Discord snowflake"),
  DISCORD_GUILD_ID: z.string().trim().regex(SNOWFLAKE_RE, "DISCORD_GUILD_ID must be a valid Discord snowflake"),
});

function parseDeployEnv(env: NodeJS.ProcessEnv) {
  const parsed = deployEnvSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`).join("\n");
    throw new Error(`Invalid deployment environment configuration:\n${details}`);
  }
  return parsed.data;
}

async function main() {
  const deployEnv = parseDeployEnv(process.env);
  const rest = new REST({ version: "10" }).setToken(deployEnv.DISCORD_TOKEN);
  const body = commands.map((command) => command.data.toJSON());
  const names = commands.map((command) => `/${command.data.name}`).join(", ");

  // Guild-scoped registration propagates immediately.
  await rest.put(Routes.applicationGuildCommands(deployEnv.DISCORD_CLIENT_ID, deployEnv.DISCORD_GUILD_ID), { body });

  // eslint-disable-next-line no-console
  console.log(`Registered ${body.length} slash command(s) [${names}] to guild ${deployEnv.DISCORD_GUILD_ID}.`);
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : "Unknown deployment error";
  // eslint-disable-next-line no-console
  console.error(`Failed to register slash commands: ${message}`);
  process.exit(1);
});
