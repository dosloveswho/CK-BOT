import { ChatInputCommandInteraction, RESTPostAPIChatInputApplicationCommandsJSONBody } from "discord.js";
import * as setupTicket from "./setupTicket";
import * as closeTicket from "./closeTicket";
import * as closeAllTickets from "./closeAllTickets";
import * as exportRoles from "./exportRoles";
import * as resend from "./resend";

export interface SlashCommandModule {
  data: {
    name: string;
    toJSON(): RESTPostAPIChatInputApplicationCommandsJSONBody;
  };
  execute(interaction: ChatInputCommandInteraction): Promise<void>;
}

/**
 * Single source of truth for slash commands, shared by both
 * src/deployCommands.ts and src/handlers/interactionRouter.ts.
 *
 * Command modules keep heavy runtime imports (config, DB, interaction handlers)
 * lazy inside execute() so deployCommands.ts can import this registry using
 * only DISCORD_TOKEN, DISCORD_CLIENT_ID, and DISCORD_GUILD_ID.
 */
export const commands: readonly SlashCommandModule[] = [setupTicket, closeTicket, closeAllTickets, exportRoles, resend];

export const commandsByName: ReadonlyMap<string, SlashCommandModule> = new Map(
  commands.map((command) => [command.data.name, command]),
);
