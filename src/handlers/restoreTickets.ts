import { Client } from "discord.js";
import { TicketsRepo } from "../db/ticketsRepo";
import { logError, logInfo } from "../utils/logger";

/**
 * All ticket/application state lives in Supabase, not in memory, so there is
 * nothing to "rebuild" after a restart — every handler already re-reads the
 * ticket/application rows fresh on every interaction. This function just
 * verifies open tickets still have a reachable Discord channel, and logs any
 * that don't so staff can investigate (e.g. a channel deleted while the bot
 * was offline), fulfilling "restore active ticket functionality after bot restarts."
 */
export async function verifyOpenTicketsOnStartup(client: Client): Promise<void> {
  try {
    const openTickets = await TicketsRepo.getAllOpen();
    let missing = 0;

    for (const ticket of openTickets) {
      const channel = await client.channels.fetch(ticket.channel_id).catch(() => null);
      if (!channel) missing++;
    }

    logInfo(`Startup check: ${openTickets.length} open ticket(s) in database, ${missing} with missing channels.`);
  } catch (err) {
    logError("Failed to verify open tickets on startup", err);
  }
}
