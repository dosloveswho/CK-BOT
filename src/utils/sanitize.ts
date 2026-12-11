/** Strips characters that could break embeds or inject markdown/mentions, and enforces length. */
export function sanitizeText(input: string, maxLength = 1024): string {
  const trimmed = input.trim();
  const noMentions = trimmed.replace(/@(everyone|here)/g, "@\u200b$1").replace(/<@&?!?\d+>/g, "[mention removed]");
  const collapsed = noMentions.replace(/\r\n/g, "\n").replace(/\n{4,}/g, "\n\n\n");
  return collapsed.length > maxLength ? `${collapsed.slice(0, maxLength - 1)}…` : collapsed;
}

export function isBlankOrWhitespace(input: string): boolean {
  return input.trim().length === 0;
}

/** Discord channel names: lowercase, 1-100 chars, letters/numbers/hyphens/underscores. */
export function sanitizeChannelNameFragment(input: string): string {
  const lowered = input.toLowerCase();
  const replaced = lowered.replace(/[^a-z0-9-_]+/g, "-").replace(/-{2,}/g, "-").replace(/^-+|-+$/g, "");
  const fallback = replaced.length > 0 ? replaced : "applicant";
  return fallback.slice(0, 80);
}

export function parsePositiveInt(input: string): number | null {
  const n = Number.parseInt(input.trim(), 10);
  if (Number.isNaN(n) || n <= 0 || n > 150) return null;
  return n;
}
