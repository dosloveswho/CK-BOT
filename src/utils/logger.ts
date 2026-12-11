import { Client, EmbedBuilder, TextChannel } from "discord.js";
import { config } from "../config";

export function logInfo(message: string, meta?: Record<string, unknown>): void {
  // eslint-disable-next-line no-console
  console.log(`[INFO] ${message}`, meta ?? "");
}

export function logError(message: string, err?: unknown): void {
  // eslint-disable-next-line no-console
  console.error(`[ERROR] ${message}`, err ?? "");
}

/**
 * Posts an embed to the application log channel. Never throws: Discord log
 * delivery failures must not block Supabase writes (which always happen first),
 * per spec section IX.
 */
export async function postToLogChannel(client: Client, embed: EmbedBuilder, files?: { attachment: Buffer; name: string }[]): Promise<boolean> {
  try {
    const channel = await client.channels.fetch(config.APPLICATION_LOG_CHANNEL_ID);
    if (!channel || !(channel instanceof TextChannel)) {
      logError("APPLICATION_LOG_CHANNEL_ID does not resolve to a text channel");
      return false;
    }
    await channel.send({ embeds: [embed], files });
    return true;
  } catch (err) {
    logError("Failed to deliver log message to Discord", err);
    return false;
  }
}
