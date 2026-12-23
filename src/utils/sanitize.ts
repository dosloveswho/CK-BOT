// ANSI escape sequences (CSI and single-character escapes).
// eslint-disable-next-line no-control-regex
const ANSI_ESCAPE_RE = /\x1b(?:\[[0-9;?]*[ -/]*[@-~]|[@-Z\\-_])/g;

// C0/C1 control chars (preserving \n and \t for multiline inputs) plus
// zero-width, bidi override/isolate, and BOM formatting characters.
// eslint-disable-next-line no-control-regex
const INVISIBLE_AND_CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;

// Tokens that should not be sliced in half by truncateSafe.
const DISCORD_TOKEN_RE = /<@!?\d+>|<@&\d+>|<#\d+>|<a?:\w+:\d+>|<t:\d+(?::[tTdDfFR])?>|<\/[^>\s]+:\d+>/g;

export interface NormalizeInputOptions {
  maxLength?: number;
  allowNewlines?: boolean;
}

/**
 * Strips ANSI, control, bidi, and zero-width characters, normalizes line endings,
 * and trims whitespace. Never mutates user content with replacement markers.
 */
export function normalizeInput(input: string, options: NormalizeInputOptions = {}): string {
  const { maxLength, allowNewlines = true } = options;
  let cleaned = input.replace(ANSI_ESCAPE_RE, "").replace(INVISIBLE_AND_CONTROL_RE, "");

  if (allowNewlines) {
    cleaned = cleaned.replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/\n{4,}/g, "\n\n\n");
  } else {
    cleaned = cleaned.replace(/[\r\n\t]+/g, " ").replace(/ {2,}/g, " ");
  }

  cleaned = cleaned.trim();
  if (maxLength !== undefined) {
    return truncateSafe(cleaned, maxLength);
  }
  return cleaned;
}

/**
 * Codepoint-safe truncation that handles tiny maxLength values and avoids
 * splitting Discord mention/emoji/timestamp tokens in half.
 */
export function truncateSafe(text: string, maxLength: number, suffix = "…"): string {
  if (maxLength <= 0) return "";
  if (text.length <= maxLength) return text;

  const targetBudget = maxLength <= suffix.length ? maxLength : maxLength - suffix.length;
  const effectiveSuffix = maxLength <= suffix.length ? "" : suffix;

  let cut = targetBudget;
  // Do not cut between a UTF-16 high surrogate and low surrogate.
  if (cut > 0) {
    const prev = text.charCodeAt(cut - 1);
    const curr = text.charCodeAt(cut);
    if (prev >= 0xd800 && prev <= 0xdbff && curr >= 0xdc00 && curr <= 0xdfff) {
      cut -= 1;
    }
  }

  // Do not cut inside a Discord structured token (<@id>, <#id>, <t:...>, etc.).
  DISCORD_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = DISCORD_TOKEN_RE.exec(text)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    if (start < cut && cut < end) {
      cut = start;
      break;
    }
    if (start >= cut) break;
  }

  return `${text.slice(0, cut)}${effectiveSuffix}`;
}

/**
 * Non-mutating storage sanitizer: strips invisible/control/bidi/ANSI chars,
 * normalizes newlines, trims, and truncates safely. Display-layer escaping
 * belongs in escapeMarkdownAndLinks, and ping suppression belongs in allowedMentions.
 */
export function sanitizeText(input: string, maxLength = 1024): string {
  return normalizeInput(input, { maxLength, allowNewlines: true });
}

/**
 * Escapes Discord markdown tokens, raw angle-bracket tokens, and masked links
 * (`[label](url)`) for safe display of untrusted text inside embeds/messages.
 */
export function escapeMarkdownAndLinks(text: string): string {
  const cleaned = text.replace(ANSI_ESCAPE_RE, "").replace(INVISIBLE_AND_CONTROL_RE, "");
  const defusedMentions = cleaned.replace(/@(everyone|here)/g, "@\u200b$1");
  const escapedTokens = defusedMentions.replace(/([\\*_~`|[\]<>])/g, "\\$1");
  return escapedTokens.replace(/(^|\n)(\s*)(#+)(?=\s|$)/g, "$1$2\\$3");
}

/**
 * True if input is empty once whitespace, zero-width, control, and ANSI chars are stripped.
 */
export function isBlankOrWhitespace(input: string): boolean {
  return normalizeInput(input, { allowNewlines: false }).length === 0;
}

/**
 * Collapses whitespace and lowercases normalized text for tolerant equality checks (e.g. signatures).
 */
export function normalizeForCompare(text: string): string {
  return normalizeInput(text, { allowNewlines: false }).replace(/\s+/g, " ").toLowerCase();
}

/**
 * Discord channel name slug: lowercase ASCII letters, digits, hyphens, underscores.
 * Trims leading/trailing hyphens and underscores, and strips trailing hyphens again after slicing.
 */
export function sanitizeChannelNameFragment(input: string, maxLength = 80): string {
  const budget = Math.max(1, maxLength);
  const folded = input.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const replaced = folded.replace(/[^a-z0-9-_]+/g, "-").replace(/-{2,}/g, "-").replace(/^[-_]+|[-_]+$/g, "");
  const base = replaced.length > 0 ? replaced : "applicant";
  const sliced = base.slice(0, budget).replace(/-+$/g, "");
  return sliced.length > 0 ? sliced : "applicant".slice(0, budget);
}

/**
 * Strictly parses a whole base-10 integer within [min, max].
 * Rejects trailing characters, decimals, signs, and scientific notation.
 */
export function parseBoundedInt(raw: string, min: number, max: number): number | null {
  const cleaned = normalizeInput(raw, { allowNewlines: false });
  if (!/^\d+$/.test(cleaned)) return null;
  const value = Number(cleaned);
  if (!Number.isSafeInteger(value) || value < min || value > max) return null;
  return value;
}

/** @deprecated Use parseBoundedInt(raw, min, max) with explicit field bounds. */
export function parsePositiveInt(input: string): number | null {
  return parseBoundedInt(input, 1, 150);
}
