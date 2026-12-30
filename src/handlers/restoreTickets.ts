import { ChannelType, Client, PermissionFlagsBits } from "discord.js";
import { config } from "../config";
import { DraftsRepo } from "../db/draftsRepo";
import { checkSupabaseHealth } from "../db/supabaseClient";
import { TicketsRepo } from "../db/ticketsRepo";
import { TicketRow } from "../types";
import { buildLogEmbed, COLORS } from "../utils/embeds";
import { logError, logInfo, logWarn, postToLogChannel } from "../utils/logger";

const FETCH_CONCURRENCY = 5;
const CATEGORY_WARN_THRESHOLD = 45;
const CATEGORY_FULL_THRESHOLD = 50;
const MAX_TIMEOUT_MS = 2_147_483_647;

const pendingSweepTimers = new Map<string, NodeJS.Timeout>();

/** Cancels any startup-rescheduled channel-deletion timers during graceful shutdown. */
export function clearStartupSweepTimers(): void {
  for (const timer of pendingSweepTimers.values()) {
    clearTimeout(timer);
  }
  pendingSweepTimers.clear();
}

function getDiscordErrorCode(err: unknown): number | undefined {
  if (typeof err !== "object" || err === null) return undefined;
  const candidate = err as { code?: unknown; rawError?: { code?: unknown } };
  if (typeof candidate.code === "number") return candidate.code;
  if (typeof candidate.rawError?.code === "number") return candidate.rawError.code;
  return undefined;
}

function isUnknownChannelError(err: unknown): boolean {
  return getDiscordErrorCode(err) === 10003;
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  const runnerCount = Math.min(concurrency, items.length);
  await Promise.all(
    Array.from({ length: runnerCount }, async () => {
      while (nextIndex < items.length) {
        const index = nextIndex++;
        results[index] = await worker(items[index]);
      }
    }),
  );

  return results;
}

async function validateStartupConfig(client: Client): Promise<void> {
  const unexpectedGuilds = Array.from(client.guilds.cache.keys()).filter(
    (id) => id !== config.DISCORD_GUILD_ID && id !== config.MIRROR_GUILD_ID,
  );
  if (config.MIRROR_GUILD_ID && config.MIRROR_GUILD_ID !== config.DISCORD_GUILD_ID) {
    const mirrorPresent = client.guilds.cache.has(config.MIRROR_GUILD_ID);
    if (mirrorPresent) {
      logInfo("Mirror guild connected (hidden from website)");
    } else {
      logWarn("Configured MIRROR_GUILD_ID was not found in bot guild cache");
    }
  }
  if (unexpectedGuilds.length > 0) {
    logWarn("Bot is present in unexpected guild(s); interactions from them will be rejected", {
      configuredGuildId: config.DISCORD_GUILD_ID,
      unexpectedGuildIds: unexpectedGuilds,
    });
  }

  const guild = await client.guilds.fetch(config.DISCORD_GUILD_ID).catch((err: unknown) => {
    logError("Configured DISCORD_GUILD_ID could not be fetched on startup", err, {
      guildId: config.DISCORD_GUILD_ID,
    });
    return null;
  });
  if (!guild) return;

  const botMember = await guild.members.fetchMe().catch((err: unknown) => {
    logError("Failed to fetch bot member in configured guild", err, { guildId: guild.id });
    return null;
  });
  if (!botMember) return;

  // Ticket category + capacity + bot permissions
  const category = await guild.channels.fetch(config.TICKET_CATEGORY_ID).catch((err: unknown) => {
    logWarn("Configured TICKET_CATEGORY_ID could not be fetched", {
      categoryId: config.TICKET_CATEGORY_ID,
      code: getDiscordErrorCode(err),
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  });
  if (!category || category.type !== ChannelType.GuildCategory) {
    logWarn("Configured TICKET_CATEGORY_ID is missing or not a category channel", {
      categoryId: config.TICKET_CATEGORY_ID,
    });
  } else {
    const childCount = guild.channels.cache.filter((ch) => ch.parentId === category.id).size;
    if (childCount >= CATEGORY_FULL_THRESHOLD) {
      logError("Ticket category is FULL (50+ channels); new applications will be blocked", undefined, {
        categoryId: category.id,
        childCount,
      });
    } else if (childCount >= CATEGORY_WARN_THRESHOLD) {
      logWarn("Ticket category is nearing Discord's 50-channel limit", {
        categoryId: category.id,
        childCount,
      });
    }

    const categoryPerms = category.permissionsFor(botMember);
    const needed: Array<[bigint, string]> = [
      [PermissionFlagsBits.ManageChannels, "ManageChannels"],
      [PermissionFlagsBits.ManageRoles, "ManageRoles"],
      [PermissionFlagsBits.ViewChannel, "ViewChannel"],
      [PermissionFlagsBits.SendMessages, "SendMessages"],
      [PermissionFlagsBits.EmbedLinks, "EmbedLinks"],
      [PermissionFlagsBits.AttachFiles, "AttachFiles"],
    ];
    const missing = needed.filter(([flag]) => !categoryPerms?.has(flag)).map(([, label]) => label);
    if (missing.length > 0) {
      logWarn("Bot is missing permissions on TICKET_CATEGORY_ID", {
        categoryId: category.id,
        missingPermissions: missing,
      });
    }
  }

  // Application log channel
  const logChannel = await client.channels.fetch(config.APPLICATION_LOG_CHANNEL_ID).catch((err: unknown) => {
    logWarn("Configured APPLICATION_LOG_CHANNEL_ID could not be fetched", {
      channelId: config.APPLICATION_LOG_CHANNEL_ID,
      code: getDiscordErrorCode(err),
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  });
  if (!logChannel || !logChannel.isTextBased() || logChannel.isDMBased() || !("send" in logChannel)) {
    logWarn("Configured APPLICATION_LOG_CHANNEL_ID is missing or not a sendable guild text channel", {
      channelId: config.APPLICATION_LOG_CHANNEL_ID,
    });
  } else {
    const logPerms = logChannel.permissionsFor(botMember);
    const needed: Array<[bigint, string]> = [
      [PermissionFlagsBits.ViewChannel, "ViewChannel"],
      [PermissionFlagsBits.SendMessages, "SendMessages"],
      [PermissionFlagsBits.EmbedLinks, "EmbedLinks"],
      [PermissionFlagsBits.AttachFiles, "AttachFiles"],
    ];
    const missing = needed.filter(([flag]) => !logPerms?.has(flag)).map(([, label]) => label);
    if (missing.length > 0) {
      logWarn("Bot is missing permissions in APPLICATION_LOG_CHANNEL_ID", {
        channelId: logChannel.id,
        missingPermissions: missing,
      });
    }
  }

  // Staff roles
  const staffRoleIds = Array.from(
    new Set([config.VERIFIED_ROLE_ID, config.STAFF_ROLE_ID_2].filter((id): id is string => Boolean(id))),
  );
  for (const roleId of staffRoleIds) {
    const role = await guild.roles.fetch(roleId).catch(() => null);
    if (!role) {
      logWarn("Configured staff role does not exist in guild", { roleId, guildId: guild.id });
    }
  }

  // Approval role allowlist
  if (config.APPROVED_ROLE_IDS.length === 0) {
    logWarn("APPROVED_ROLE_IDS is empty; application approvals will fail closed until configured");
  } else {
    if (!botMember.permissions.has(PermissionFlagsBits.ManageRoles)) {
      logWarn("Bot lacks guild-level ManageRoles permission; approvals cannot grant roles");
    }
    for (const roleId of config.APPROVED_ROLE_IDS) {
      const role = await guild.roles.fetch(roleId).catch(() => null);
      if (!role) {
        logWarn("Role in APPROVED_ROLE_IDS was not found in guild", { roleId });
      } else if (role.id === guild.id || role.managed || role.position >= botMember.roles.highest.position) {
        logWarn("Role in APPROVED_ROLE_IDS is not assignable by the bot (managed, @everyone, or >= bot highest role)", {
          roleId,
          roleName: role.name,
          managed: role.managed,
          rolePosition: role.position,
          botHighestPosition: botMember.roles.highest.position,
        });
      }
    }
  }
}

async function executePendingDelete(client: Client, ticket: TicketRow): Promise<"deleted" | "already_gone" | "failed"> {
  try {
    const channel = await client.channels.fetch(ticket.channel_id);
    if (channel && !channel.isDMBased()) {
      await channel.delete("Scheduled ticket close deletion resumed after restart");
    }
    await TicketsRepo.clearPendingDelete(ticket.id);
    logInfo("Startup sweep deleted closed ticket channel", {
      ticketId: ticket.id,
      ticketNumber: ticket.ticket_number,
      channelId: ticket.channel_id,
    });
    return "deleted";
  } catch (err) {
    if (isUnknownChannelError(err)) {
      await TicketsRepo.clearPendingDelete(ticket.id).catch((clearErr) =>
        logWarn("Failed to clear pending_delete_at for already-deleted channel", {
          ticketId: ticket.id,
          channelId: ticket.channel_id,
          error: clearErr instanceof Error ? clearErr.message : String(clearErr),
        }),
      );
      logInfo("Startup sweep cleared pending delete for already-deleted channel", {
        ticketId: ticket.id,
        ticketNumber: ticket.ticket_number,
        channelId: ticket.channel_id,
      });
      return "already_gone";
    }

    logWarn("Startup sweep failed to delete closed ticket channel (will retry next boot)", {
      ticketId: ticket.id,
      ticketNumber: ticket.ticket_number,
      channelId: ticket.channel_id,
      code: getDiscordErrorCode(err),
      error: err instanceof Error ? err.message : String(err),
    });
    return "failed";
  }
}

/**
 * Runs on ClientReady: checks Supabase health, validates Discord configuration,
 * purges expired drafts, reconciles OPEN/CLOSING tickets (marking genuinely
 * deleted channels ORPHANED without touching transient fetch failures), and
 * sweeps CLOSED tickets whose pending_delete_at survived a restart.
 */
export async function verifyOpenTicketsOnStartup(client: Client): Promise<void> {
  try {
    const health = await checkSupabaseHealth();
    if (!health.ok) {
      logError("Supabase health check failed on startup; skipping ticket reconciliation", undefined, {
        error: health.error,
      });
      return;
    }

    await validateStartupConfig(client);

    try {
      const purged = await DraftsRepo.purgeExpired();
      if (purged > 0) {
        logInfo("Purged expired application drafts on startup", { purged });
      }
    } catch (err) {
      logWarn("Failed to purge expired application drafts on startup", {
        error: err instanceof Error ? err.message : String(err),
      });
    }

    const openTickets = await TicketsRepo.getAllOpen();
    let orphaned = 0;
    let transientFailures = 0;
    let unlinked = 0;

    await mapWithConcurrency(openTickets, FETCH_CONCURRENCY, async (ticket) => {
      if (!ticket.application_id) {
        unlinked++;
        logWarn("Open ticket has no linked application_id", {
          ticketId: ticket.id,
          ticketNumber: ticket.ticket_number,
          channelId: ticket.channel_id,
          applicantId: ticket.applicant_id,
        });
      }

      try {
        await client.channels.fetch(ticket.channel_id);
      } catch (err) {
        if (!isUnknownChannelError(err)) {
          transientFailures++;
          logWarn("Transient error checking open ticket channel on startup (leaving ticket OPEN)", {
            ticketId: ticket.id,
            ticketNumber: ticket.ticket_number,
            channelId: ticket.channel_id,
            applicantId: ticket.applicant_id,
            code: getDiscordErrorCode(err),
            error: err instanceof Error ? err.message : String(err),
          });
          return;
        }

        const marked = await TicketsRepo.markOrphanedByChannel(
          ticket.channel_id,
          "Ticket channel was missing on bot startup.",
          "system:startup-check",
        ).catch((markErr) => {
          logError("Failed to mark missing ticket orphaned on startup", markErr, {
            ticketId: ticket.id,
            channelId: ticket.channel_id,
          });
          return false;
        });

        if (marked) {
          orphaned++;
          logWarn("Open ticket channel missing on startup; marked ORPHANED", {
            ticketId: ticket.id,
            ticketNumber: ticket.ticket_number,
            channelId: ticket.channel_id,
            applicantId: ticket.applicant_id,
            applicationId: ticket.application_id,
          });
          await postToLogChannel(
            client,
            buildLogEmbed(
              "Ticket Marked Orphaned (Startup Check)",
              {
                Ticket: ticket.ticket_number ? `#${String(ticket.ticket_number).padStart(4, "0")}` : ticket.id,
                "Channel ID": ticket.channel_id,
                Applicant: `<@${ticket.applicant_id}>`,
                "Application ID": ticket.application_id ?? "—",
                Reason: "Channel no longer exists (Discord 10003) during startup reconciliation.",
              },
              COLORS.orphaned,
            ),
          );
        }
      }
    });

    logInfo("Startup open-ticket check complete", {
      totalOpen: openTickets.length,
      orphaned,
      transientFailures,
      unlinked,
    });

    // Sweep CLOSED tickets with pending_delete_at left over from a prior restart.
    const pendingDeletes = await TicketsRepo.getClosedWithPendingDelete();
    let deletedNow = 0;
    let alreadyGone = 0;
    let rescheduled = 0;
    let sweepFailed = 0;

    await mapWithConcurrency(pendingDeletes, FETCH_CONCURRENCY, async (ticket) => {
      const targetMs = ticket.pending_delete_at ? Date.parse(ticket.pending_delete_at) : Number.NaN;
      const remainingMs = Number.isFinite(targetMs) ? targetMs - Date.now() : 0;

      if (remainingMs <= 0) {
        const outcome = await executePendingDelete(client, ticket);
        if (outcome === "deleted") deletedNow++;
        else if (outcome === "already_gone") alreadyGone++;
        else sweepFailed++;
        return;
      }

      const delay = Math.min(remainingMs, MAX_TIMEOUT_MS);
      const timer = setTimeout(() => {
        pendingSweepTimers.delete(ticket.id);
        void executePendingDelete(client, ticket);
      }, delay);
      timer.unref?.();
      pendingSweepTimers.set(ticket.id, timer);
      rescheduled++;
    });

    if (pendingDeletes.length > 0) {
      logInfo("Startup pending-delete sweep complete", {
        pendingDeletesFound: pendingDeletes.length,
        deletedNow,
        alreadyGone,
        rescheduled,
        failed: sweepFailed,
      });
    }
  } catch (err) {
    logError("Failed to verify open tickets on startup", err);
  }
}
