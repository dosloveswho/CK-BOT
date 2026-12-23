import { AttachmentBuilder, Channel, Client, GuildTextBasedChannel, Message, Role, TextChannel, User } from "discord.js";
import { ExportReturnType, generateFromMessages } from "discord-html-transcripts";
import { config } from "../config";
import { supabase } from "../db/supabaseClient";
import { StaffActionsRepo } from "../db/staffActionsRepo";
import { ApplicationRow, TicketRow } from "../types";
import { buildTranscriptFilename } from "../utils/channelNaming";
import { buildLogEmbed } from "../utils/embeds";
import { logError, postToLogChannel } from "../utils/logger";

/** Safe cap under Discord's 10 MiB bot upload limit (leaves headroom for multipart/embed overhead). */
const MAX_DISCORD_UPLOAD_BYTES = Math.floor(9.5 * 1024 * 1024);
const FETCH_PAGE_SIZE = 100;
const FETCH_MAX_RETRIES = 2;
const SIGNED_URL_EXPIRES_SECONDS = 7 * 24 * 3600;
const STAFF_HISTORY_MAX_CHARS = 1000;
const FAILURE_REASON_MAX_CHARS = 1024;
const DEFAULT_CHUNK_SIZE = 250;

export interface TranscriptResult {
  success: boolean;
  messageUrl?: string;
  transcriptUrl?: string;
  storagePath?: string;
  messageCount?: number;
  sizeBytes?: number;
  partCount?: number;
  error?: string;
}

function isGuildSendableChannel(channel: unknown): channel is GuildTextBasedChannel {
  if (!channel || typeof channel !== "object") return false;
  const candidate = channel as { isTextBased?: () => boolean; isDMBased?: () => boolean; send?: unknown };
  return (
    typeof candidate.isTextBased === "function" &&
    candidate.isTextBased() &&
    typeof candidate.isDMBased === "function" &&
    !candidate.isDMBased() &&
    typeof candidate.send === "function"
  );
}

function formatDiscordTs(iso: string | null | undefined, style: "f" | "R" = "f"): string {
  if (!iso) return "—";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "—";
  return `<t:${Math.floor(ms / 1000)}:${style}>`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function truncateChars(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  if (maxLen <= 1) return text.slice(0, maxLen);
  return `${text.slice(0, maxLen - 1)}…`;
}

/** Truncates staff history on line boundaries so `<@id>` mentions are never split mid-token. */
function truncateLines(lines: string[], maxLen: number): string {
  if (lines.length === 0) return "No staff actions recorded.";
  const included: string[] = [];
  let currentLen = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const remainingAfter = lines.length - (i + 1);
    const overflowNotice = remainingAfter > 0 ? `\n… (+${remainingAfter} more)` : "";
    const addition = (included.length > 0 ? 1 : 0) + line.length;

    if (currentLen + addition + overflowNotice.length <= maxLen) {
      included.push(line);
      currentLen += addition;
      continue;
    }

    if (included.length === 0) {
      const reserve = overflowNotice.length + 1;
      const sliceMax = Math.max(0, maxLen - reserve);
      const safeLine = line.slice(0, sliceMax).replace(/<[@#&]?!?\d*$/, "");
      return `${safeLine}…${overflowNotice}`;
    }

    return `${included.join("\n")}\n… (+${lines.length - i} more)`;
  }

  return included.join("\n");
}

function withPartSuffix(filename: string, part: number, total: number): string {
  const dot = filename.lastIndexOf(".");
  if (dot === -1) return `${filename}-part${part}of${total}`;
  return `${filename.slice(0, dot)}-part${part}of${total}${filename.slice(dot)}`;
}

/**
 * Escapes only the JSON payload inside discord-html-transcripts' inline
 * `window.$discordMessage` `<script>` tag to prevent stored XSS via attacker-
 * controlled Discord display names, nicknames, or hoisted role names containing
 * `</script>` or line-separator characters. Walks JSON string boundaries so a
 * forged `}}</script>` inside a string cannot terminate the scan early.
 */
export function escapeTranscriptProfilesScript(html: string): string {
  const openMatch = /<script[^>]*>window\.\$discordMessage=/.exec(html);
  if (!openMatch) return html;

  const jsonStart = openMatch.index + openMatch[0].length;
  if (html[jsonStart] !== "{") return html;

  let depth = 0;
  let inString = false;
  let escaped = false;
  let jsonEnd = -1;

  for (let i = jsonStart; i < html.length; i++) {
    const ch = html[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) {
        jsonEnd = i + 1;
        break;
      }
    }
  }

  if (jsonEnd === -1) return html;

  const rawPayload = html.slice(jsonStart, jsonEnd);
  const safePayload = rawPayload
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");

  return html.slice(0, jsonStart) + safePayload + html.slice(jsonEnd);
}

/** Fetch all messages chronologically with per-page retries. */
async function fetchAllMessages(channel: TextChannel): Promise<Message[]> {
  const allMessages: Message[] = [];
  let beforeId: string | undefined;

  while (true) {
    let page = null;
    let lastErr: unknown;

    for (let attempt = 0; attempt <= FETCH_MAX_RETRIES; attempt++) {
      try {
        page = await channel.messages.fetch(
          beforeId ? { limit: FETCH_PAGE_SIZE, before: beforeId } : { limit: FETCH_PAGE_SIZE },
        );
        break;
      } catch (err) {
        lastErr = err;
        if (attempt < FETCH_MAX_RETRIES) {
          await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
        }
      }
    }

    if (!page) {
      throw lastErr ?? new Error("Failed to fetch channel messages.");
    }

    allMessages.push(...page.values());
    beforeId = page.lastKey();
    if (page.size < FETCH_PAGE_SIZE) break;
  }

  return allMessages.reverse();
}

/** Per-transcript memoized mention resolvers (caches misses as null to avoid 429 storms). */
function createCachedCallbacks(channel: TextChannel) {
  const channelCache = new Map<string, Channel | null>();
  const userCache = new Map<string, User | null>();
  const roleCache = new Map<string, Role | null>();

  return {
    resolveChannel: async (id: string): Promise<Channel | null> => {
      if (channelCache.has(id)) return channelCache.get(id) ?? null;
      const existing = channel.client.channels.cache.get(id);
      if (existing) {
        channelCache.set(id, existing);
        return existing;
      }
      const fetched = await channel.client.channels.fetch(id).catch(() => null);
      channelCache.set(id, fetched);
      return fetched;
    },
    resolveUser: async (id: string): Promise<User | null> => {
      if (userCache.has(id)) return userCache.get(id) ?? null;
      const existing = channel.client.users.cache.get(id);
      if (existing) {
        userCache.set(id, existing);
        return existing;
      }
      const fetched = await channel.client.users.fetch(id).catch(() => null);
      userCache.set(id, fetched);
      return fetched;
    },
    resolveRole: async (id: string): Promise<Role | null> => {
      if (roleCache.has(id)) return roleCache.get(id) ?? null;
      const existing = channel.guild.roles.cache.get(id);
      if (existing) {
        roleCache.set(id, existing);
        return existing;
      }
      const fetched = await channel.guild.roles.fetch(id).catch(() => null);
      roleCache.set(id, fetched);
      return fetched;
    },
  };
}

async function renderSafeHtml(
  messages: Message[],
  channel: TextChannel,
  callbacks: ReturnType<typeof createCachedCallbacks>,
  footerText: string,
): Promise<{ html: string; buffer: Buffer }> {
  const rawHtml = await generateFromMessages(messages, channel, {
    returnType: ExportReturnType.String,
    saveImages: false,
    poweredBy: false,
    footerText,
    callbacks,
  });
  const safeHtml = escapeTranscriptProfilesScript(rawHtml);
  return { html: safeHtml, buffer: Buffer.from(safeHtml, "utf8") };
}

async function buildSafeChunks(
  messages: Message[],
  channel: TextChannel,
  callbacks: ReturnType<typeof createCachedCallbacks>,
): Promise<Buffer[]> {
  if (messages.length === 0) {
    const empty = await renderSafeHtml([], channel, callbacks, "Exported 0 messages.");
    return [empty.buffer];
  }

  const buffers: Buffer[] = [];
  let index = 0;
  let chunkSize = Math.min(DEFAULT_CHUNK_SIZE, messages.length);

  while (index < messages.length) {
    const slice = messages.slice(index, index + chunkSize);
    const rendered = await renderSafeHtml(
      slice,
      channel,
      callbacks,
      `Exported {number} message{s} (chunk starting at #${index + 1} of ${messages.length}).`,
    );

    if (rendered.buffer.byteLength <= MAX_DISCORD_UPLOAD_BYTES) {
      buffers.push(rendered.buffer);
      index += slice.length;
      chunkSize = Math.min(DEFAULT_CHUNK_SIZE, messages.length - index || DEFAULT_CHUNK_SIZE);
      continue;
    }

    if (slice.length === 1) {
      throw new Error("A single message exceeds Discord's upload size limit.");
    }
    chunkSize = Math.max(1, Math.floor(slice.length / 2));
  }

  return buffers;
}

async function uploadToStorage(storagePath: string, buffer: Buffer): Promise<string | null> {
  const bucket = config.TRANSCRIPT_STORAGE_BUCKET;
  if (!bucket) return null;

  const { error: uploadError } = await supabase.storage.from(bucket).upload(storagePath, buffer, {
    contentType: "text/html; charset=utf-8",
    upsert: true,
  });
  if (uploadError) {
    logError("Failed to upload oversized transcript to Supabase Storage", uploadError);
    return null;
  }

  const { data: signed, error: signError } = await supabase.storage
    .from(bucket)
    .createSignedUrl(storagePath, SIGNED_URL_EXPIRES_SECONDS);
  if (signError || !signed?.signedUrl) {
    logError("Failed to create signed URL for stored transcript", signError);
    return null;
  }

  return signed.signedUrl;
}

function buildSummaryFields(
  channel: TextChannel,
  ticket: TicketRow,
  application: ApplicationRow | null,
  closedByUserId: string,
  closedAtIso: string,
  messageCount: number,
  sizeBytes: number,
  staffHistoryText: string,
  extra?: Record<string, string>,
): Record<string, string> {
  const fields: Record<string, string> = {
    "Channel Name": channel.name,
    "Ticket Number": ticket.ticket_number ? `#${String(ticket.ticket_number).padStart(4, "0")}` : "—",
    "Ticket ID": ticket.id,
    "Application ID": application?.id ?? "—",
    "Applicant Discord ID": ticket.applicant_id,
    "Character Name": application?.character_name ?? "—",
    "Application Status": application?.status ?? "—",
    "Opened At": formatDiscordTs(ticket.created_at),
    "Closed By": `<@${closedByUserId}>`,
    "Closed At": formatDiscordTs(closedAtIso),
    "Message Count": String(messageCount),
    "Transcript Size": formatBytes(sizeBytes),
  };

  if (application?.reviewed_by) {
    fields["Reviewed By"] = application.reviewed_by === "system" ? "System" : `<@${application.reviewed_by}>`;
  }
  if (application?.assigned_role_id) {
    fields["Assigned Role"] = `<@&${application.assigned_role_id}>`;
  }
  if (application?.status === "REJECTED" && application.rejection_reason) {
    fields["Rejection Reason"] = truncateChars(application.rejection_reason, 1024);
  }
  if (application?.status === "CK" && application.ck_reason) {
    fields["CK Reason"] = truncateChars(application.ck_reason, 1024);
  }
  if (application?.agreement_accepted) {
    fields["CK Agreement"] = `Accepted (${application.agreement_version ?? "?"}) ${formatDiscordTs(application.agreement_timestamp)}`;
  }

  fields["Staff Action History"] = staffHistoryText;
  if (extra) {
    Object.assign(fields, extra);
  }
  return fields;
}

/**
 * Generates an XSS-hardened HTML transcript of the ticket channel and delivers
 * it with a summary embed to APPLICATION_LOG_CHANNEL_ID. Handles oversized
 * transcripts via private Supabase Storage (if configured) or multi-part HTML
 * chunk uploads so large tickets remain closable. Never throws.
 */
export async function generateAndUploadTranscript(
  client: Client,
  channel: TextChannel,
  ticket: TicketRow,
  application: ApplicationRow | null,
  closedByUserId: string,
): Promise<TranscriptResult> {
  try {
    const logChannel = await client.channels.fetch(config.APPLICATION_LOG_CHANNEL_ID);
    if (!isGuildSendableChannel(logChannel)) {
      return { success: false, error: "Application log channel is not configured correctly." };
    }

    let staffHistoryText = "No staff actions recorded.";
    if (application) {
      try {
        const staffHistory = await StaffActionsRepo.listForApplication(application.id);
        const lines = staffHistory.map(
          (a) =>
            `${a.action} by ${a.staff_id.startsWith("system") ? a.staff_id : `<@${a.staff_id}>`}${a.reason ? ` — ${a.reason}` : ""} (${formatDiscordTs(a.created_at)})`,
        );
        staffHistoryText = truncateLines(lines, STAFF_HISTORY_MAX_CHARS);
      } catch (err) {
        logError("Failed to load staff action history for transcript (continuing without it)", err);
        staffHistoryText = "⚠️ Staff action history could not be loaded.";
      }
    } else {
      staffHistoryText = "Application record missing — no staff action history available.";
    }

    const now = new Date();
    const closedAtIso = now.toISOString();
    const filename = buildTranscriptFilename(channel.name, ticket.ticket_number, now);
    const messages = await fetchAllMessages(channel);
    const callbacks = createCachedCallbacks(channel);
    const full = await renderSafeHtml(messages, channel, callbacks, "Exported {number} message{s}.");
    const totalSizeBytes = full.buffer.byteLength;

    // Case 1: Fits in a single Discord upload.
    if (totalSizeBytes <= MAX_DISCORD_UPLOAD_BYTES) {
      const summaryEmbed = buildLogEmbed(
        "Ticket Closed — Transcript",
        buildSummaryFields(channel, ticket, application, closedByUserId, closedAtIso, messages.length, totalSizeBytes, staffHistoryText),
        0x747f8d,
      );
      const attachment = new AttachmentBuilder(full.buffer, { name: filename });
      const sentMessage = await logChannel.send({
        embeds: [summaryEmbed],
        files: [attachment],
        allowedMentions: { parse: [] },
      });
      return {
        success: true,
        messageUrl: sentMessage.url,
        transcriptUrl: sentMessage.url,
        messageCount: messages.length,
        sizeBytes: totalSizeBytes,
        partCount: 1,
      };
    }

    // Case 2: Oversized — try private Supabase Storage first if configured.
    if (config.TRANSCRIPT_STORAGE_BUCKET) {
      const storagePath = `transcripts/${ticket.id}/${filename}`;
      const signedUrl = await uploadToStorage(storagePath, full.buffer);
      if (signedUrl) {
        const summaryEmbed = buildLogEmbed(
          "Ticket Closed — Transcript (Archived to Storage)",
          buildSummaryFields(channel, ticket, application, closedByUserId, closedAtIso, messages.length, totalSizeBytes, staffHistoryText, {
            "Archive Link": `[Download Transcript](${signedUrl}) (expires in 7 days)`,
            Note: "Transcript exceeded Discord's upload limit and was uploaded to private storage.",
          }),
          0x747f8d,
        );
        const sentMessage = await logChannel.send({
          embeds: [summaryEmbed],
          allowedMentions: { parse: [] },
        });
        return {
          success: true,
          messageUrl: sentMessage.url,
          transcriptUrl: signedUrl,
          storagePath,
          messageCount: messages.length,
          sizeBytes: totalSizeBytes,
          partCount: 1,
        };
      }
    }

    // Case 3: Fallback — split messages into valid multi-part HTML chunks under Discord's limit.
    const chunks = await buildSafeChunks(messages, channel, callbacks);
    const totalParts = chunks.length;
    const summaryEmbed = buildLogEmbed(
      `Ticket Closed — Transcript (Part 1/${totalParts})`,
      buildSummaryFields(channel, ticket, application, closedByUserId, closedAtIso, messages.length, totalSizeBytes, staffHistoryText, {
        Parts: `${totalParts} HTML files (split to fit Discord's upload limit)`,
      }),
      0x747f8d,
    );

    const firstSent = await logChannel.send({
      embeds: [summaryEmbed],
      files: [new AttachmentBuilder(chunks[0], { name: withPartSuffix(filename, 1, totalParts) })],
      allowedMentions: { parse: [] },
    });

    for (let i = 1; i < totalParts; i++) {
      const partEmbed = buildLogEmbed(
        `Ticket Closed — Transcript (Part ${i + 1}/${totalParts})`,
        {
          "Ticket ID": ticket.id,
          "Channel Name": channel.name,
          Part: `${i + 1} of ${totalParts}`,
          Size: formatBytes(chunks[i].byteLength),
        },
        0x747f8d,
      );
      await logChannel.send({
        embeds: [partEmbed],
        files: [new AttachmentBuilder(chunks[i], { name: withPartSuffix(filename, i + 1, totalParts) })],
        allowedMentions: { parse: [] },
      });
    }

    return {
      success: true,
      messageUrl: firstSent.url,
      transcriptUrl: firstSent.url,
      messageCount: messages.length,
      sizeBytes: totalSizeBytes,
      partCount: totalParts,
    };
  } catch (err) {
    logError("Transcript generation/upload failed", err);
    return {
      success: false,
      error: "Could not generate or deliver the ticket transcript. Check bot logs for details.",
    };
  }
}

export async function notifyTranscriptFailure(client: Client, channel: TextChannel, reason: string): Promise<void> {
  await postToLogChannel(
    client,
    buildLogEmbed(
      "Transcript Delivery FAILED",
      {
        Channel: `<#${channel.id}>`,
        Reason: truncateChars(reason || "Unknown error", FAILURE_REASON_MAX_CHARS),
      },
      0xed4245,
    ),
  ).catch(() => undefined);
}
