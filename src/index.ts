import { Client, Events, GatewayIntentBits, Partials } from "discord.js";
import { config } from "./config";
import { TicketsRepo } from "./db/ticketsRepo";
import { startBotJobWorker, stopBotJobWorker } from "./handlers/botJobWorker";
import { routeInteraction } from "./handlers/interactionRouter";
import { clearStartupSweepTimers, verifyOpenTicketsOnStartup } from "./handlers/restoreTickets";
import { handleGuildRoleDelete, handleGuildRoleUpdate, syncGuildRolesCache } from "./handlers/roleCacheSync";
import {
  handleMemberCacheRemove,
  handleMemberCacheUpdate,
  startRosterSyncSchedule,
  stopRosterSyncSchedule,
  syncGuildMembersCache,
} from "./handlers/memberRosterSync";
import { clearAllPendingCloseTimers } from "./interactions/closeTicket";
import { buildLogEmbed, COLORS, formatDiscordTimestamp } from "./utils/embeds";
import { logError, logInfo, logWarn, postToLogChannel } from "./utils/logger";
import { escapeMarkdownAndLinks } from "./utils/sanitize";

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    // Needed for Events.GuildMemberRemove so staff are warned when an applicant leaves mid-review.
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
  partials: [Partials.Channel, Partials.Message],
});

let shuttingDown = false;

async function shutdown(signal: string, exitCode = 0): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;

  logInfo(`Received ${signal}; shutting down gracefully`, {
    note: "Any CLOSED tickets with pending_delete_at will be swept on next startup.",
  });

  clearAllPendingCloseTimers();
  clearStartupSweepTimers();
  stopRosterSyncSchedule();
  stopBotJobWorker();

  try {
    client.destroy();
  } catch (err) {
    logWarn("Error destroying Discord client during shutdown", {
      error: err instanceof Error ? err.message : String(err),
    });
  }

  process.exit(exitCode);
}

client.once(Events.ClientReady, async (readyClient) => {
  logInfo(`Logged in as ${readyClient.user.tag}`, {
    guildId: config.DISCORD_GUILD_ID,
    guildsCount: readyClient.guilds.cache.size,
  });
  await verifyOpenTicketsOnStartup(readyClient);

  const primaryGuild = await readyClient.guilds.fetch(config.DISCORD_GUILD_ID).catch((err: unknown) => {
    logWarn("Could not fetch configured guild for role cache sync", {
      guildId: config.DISCORD_GUILD_ID,
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  });
  if (primaryGuild) {
    await syncGuildRolesCache(primaryGuild);
    await syncGuildMembersCache(primaryGuild);
    startRosterSyncSchedule(primaryGuild);
  }

  startBotJobWorker(readyClient);
});

client.on(Events.InteractionCreate, (interaction) => {
  void routeInteraction(interaction).catch((err) => {
    logError("Fatal error escaped interactionRouter", err, { correlationId: interaction.id });
  });
});

client.on(Events.ChannelDelete, async (channel) => {
  try {
    if (channel.isDMBased() || channel.guildId !== config.DISCORD_GUILD_ID) return;

    const ticket = await TicketsRepo.getByChannelId(channel.id);
    if (!ticket || (ticket.status !== "OPEN" && ticket.status !== "CLOSING")) return;

    const marked = await TicketsRepo.markOrphanedByChannel(
      channel.id,
      "Ticket channel was deleted manually in Discord.",
      "system:channel-deleted",
    );
    if (!marked) return;

    logWarn("Ticket channel deleted manually; marked ORPHANED", {
      ticketId: ticket.id,
      ticketNumber: ticket.ticket_number,
      channelId: channel.id,
      applicantId: ticket.applicant_id,
      applicationId: ticket.application_id,
    });

    await postToLogChannel(
      client,
      buildLogEmbed(
        "Ticket Channel Deleted Manually",
        {
          Ticket: ticket.ticket_number ? `#${String(ticket.ticket_number).padStart(4, "0")}` : ticket.id,
          "Channel ID": channel.id,
          Applicant: `<@${ticket.applicant_id}>`,
          "Application ID": ticket.application_id ?? "—",
          Status: "Marked ORPHANED (cannot be reopened via /resend)",
          "Detected At": formatDiscordTimestamp(new Date().toISOString(), "f"),
        },
        COLORS.orphaned,
      ),
    );
  } catch (err) {
    logError("Failed to handle manual channelDelete for ticket", err, { channelId: channel.id });
  }
});

client.on(Events.GuildMemberAdd, (member) => {
  void handleMemberCacheUpdate(member);
});

client.on(Events.GuildMemberUpdate, (_oldMember, newMember) => {
  void handleMemberCacheUpdate(newMember);
});

client.on(Events.GuildMemberRemove, async (member) => {
  void handleMemberCacheRemove(member);
  try {
    if (member.guild.id !== config.DISCORD_GUILD_ID) return;

    const ticket = await TicketsRepo.findActiveByApplicant(member.id);
    if (!ticket || ticket.status !== "OPEN") return;

    const channel = await client.channels.fetch(ticket.channel_id).catch(() => null);
    if (!channel || !channel.isTextBased() || channel.isDMBased() || !("send" in channel)) {
      logWarn("Applicant left server but their open ticket channel could not be fetched", {
        userId: member.id,
        ticketId: ticket.id,
        channelId: ticket.channel_id,
      });
      return;
    }

    const displayUser = escapeMarkdownAndLinks(member.user?.username ?? "unknown user");
    await channel.send({
      embeds: [
        buildLogEmbed(
          "⚠️ Applicant Left the Server",
          {
            Applicant: `<@${member.id}> (${displayUser})`,
            Ticket: ticket.ticket_number ? `#${String(ticket.ticket_number).padStart(4, "0")}` : ticket.id,
            "Left At": formatDiscordTimestamp(new Date().toISOString(), "f"),
            Note: "This ticket was **not** auto-closed. Staff should review whether to reject or close it.",
          },
          COLORS.pending,
        ),
      ],
      allowedMentions: { parse: [] },
    });

    logWarn("Applicant left server while ticket is OPEN; posted staff warning", {
      userId: member.id,
      ticketId: ticket.id,
      ticketNumber: ticket.ticket_number,
      channelId: ticket.channel_id,
    });
  } catch (err) {
    logError("Failed to handle guildMemberRemove for applicant", err, { userId: member.id });
  }
});

client.on(Events.GuildRoleUpdate, (_oldRole, newRole) => {
  void handleGuildRoleUpdate(newRole);
});

client.on(Events.GuildRoleDelete, (role) => {
  void handleGuildRoleDelete(role);
});

client.on(Events.Error, (err) => logError("Discord client error", err));
client.on(Events.Warn, (warning) => logWarn("Discord client warning", { warning }));
client.on(Events.ShardError, (err, shardId) => logError("Discord shard error", err, { shardId }));
client.on(Events.ShardDisconnect, (event, shardId) => {
  logWarn("Discord shard disconnected", { shardId, code: event.code, reason: event.reason });
});
client.on(Events.ShardReconnecting, (shardId) => {
  logInfo("Discord shard reconnecting", { shardId });
});

process.on("unhandledRejection", (reason) => logError("Unhandled promise rejection", reason));
process.on("uncaughtException", (err) => {
  logError("Uncaught exception; initiating shutdown", err);
  void shutdown("uncaughtException", 1);
});
process.on("SIGTERM", () => void shutdown("SIGTERM", 0));
process.on("SIGINT", () => void shutdown("SIGINT", 0));

client.login(config.DISCORD_TOKEN).catch((err) => {
  logError("Failed to log in to Discord", err);
  process.exit(1);
});
