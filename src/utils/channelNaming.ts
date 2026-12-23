import { sanitizeChannelNameFragment } from "./sanitize";

const APPLICATION_PREFIX = "application-";
const DISCORD_CHANNEL_NAME_MAX = 100;

function padTicketNumber(ticketNumber: number): string {
  return String(Math.max(0, Math.trunc(ticketNumber))).padStart(4, "0");
}

/**
 * Builds a collision-resistant Discord ticket channel name such as
 * `application-john-0042`, clamped to <= 100 characters without a trailing `-`.
 */
export function buildApplicationChannelName(username: string, ticketNumber: number): string {
  const padded = padTicketNumber(ticketNumber);
  const maxSlugLength = Math.max(1, DISCORD_CHANNEL_NAME_MAX - APPLICATION_PREFIX.length - 1 - padded.length);
  const slug = sanitizeChannelNameFragment(username, maxSlugLength);
  return `${APPLICATION_PREFIX}${slug}-${padded}`;
}

/**
 * Builds a safe transcript HTML filename such as
 * `transcript-john-0042-2026-12-23.html`, avoiding double `application-` prefixes
 * or duplicated ticket number suffixes.
 */
export function buildTranscriptFilename(channelName: string, ticketNumber?: number | null, date: Date = new Date()): string {
  const stripped = channelName.replace(/^application-/i, "");
  const slug = sanitizeChannelNameFragment(stripped, 64);

  const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;
  const datePart = safeDate.toISOString().slice(0, 10);

  let numberPart = "";
  if (ticketNumber !== undefined && ticketNumber !== null && Number.isFinite(ticketNumber)) {
    const padded = padTicketNumber(ticketNumber);
    if (!slug.endsWith(`-${padded}`)) {
      numberPart = `-${padded}`;
    }
  }

  return `transcript-${slug}${numberPart}-${datePart}.html`;
}
