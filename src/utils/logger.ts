import { Client, EmbedBuilder } from "discord.js";
import { config } from "../config";

export type LogLevel = "debug" | "info" | "warn" | "error";

export interface LogMeta extends Record<string, unknown> {
  correlationId?: string;
}

const LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const SENSITIVE_KEY_RE = /token|secret|password|apikey|api_key|service_role|authorization|cookie|set-cookie/i;
const MAX_REDACT_DEPTH = 6;

function getSecretValues(): string[] {
  const candidates = [config.DISCORD_TOKEN, config.SUPABASE_SERVICE_ROLE_KEY];
  return candidates.filter((value): value is string => typeof value === "string" && value.length >= 8);
}

function redactString(value: string): string {
  let out = value;
  for (const secret of getSecretValues()) {
    if (out.includes(secret)) {
      out = out.split(secret).join("[REDACTED]");
    }
  }
  return out;
}

function serializeError(err: Error, seen: WeakSet<object>, depth: number): Record<string, unknown> {
  const extra = err as Error & { code?: unknown; status?: unknown; details?: unknown; hint?: unknown };
  const serialized: Record<string, unknown> = {
    name: err.name,
    message: redactString(err.message),
  };
  if (extra.code !== undefined) serialized.code = redactValue(extra.code, seen, depth + 1);
  if (extra.status !== undefined) serialized.status = redactValue(extra.status, seen, depth + 1);
  if (extra.details !== undefined) serialized.details = redactValue(extra.details, seen, depth + 1);
  if (extra.hint !== undefined) serialized.hint = redactValue(extra.hint, seen, depth + 1);
  if (err.stack) serialized.stack = redactString(err.stack);
  return serialized;
}

function redactValue(value: unknown, seen: WeakSet<object>, depth: number): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return redactString(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "symbol") return value.toString();
  if (typeof value === "function") return `[Function ${value.name || "anonymous"}]`;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "Invalid Date" : value.toISOString();
  if (depth >= MAX_REDACT_DEPTH) return "[MaxDepth]";

  if (typeof value === "object") {
    if (seen.has(value)) return "[Circular]";
    seen.add(value);

    if (value instanceof Error) {
      return serializeError(value, seen, depth);
    }
    if (Array.isArray(value)) {
      return value.map((item) => redactValue(item, seen, depth + 1));
    }
    if (value instanceof Map) {
      const obj: Record<string, unknown> = {};
      for (const [k, v] of value.entries()) {
        const keyStr = String(k);
        obj[keyStr] = SENSITIVE_KEY_RE.test(keyStr) ? "[REDACTED]" : redactValue(v, seen, depth + 1);
      }
      return obj;
    }
    if (value instanceof Set) {
      return Array.from(value.values()).map((item) => redactValue(item, seen, depth + 1));
    }

    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SENSITIVE_KEY_RE.test(key) ? "[REDACTED]" : redactValue(entry, seen, depth + 1);
    }
    return out;
  }

  return String(value);
}

function shouldLog(level: LogLevel): boolean {
  return LEVEL_PRIORITY[level] >= LEVEL_PRIORITY[config.LOG_LEVEL];
}

function emit(level: LogLevel, message: string, meta?: LogMeta, err?: unknown): void {
  if (!shouldLog(level)) return;

  const seen = new WeakSet<object>();
  const payload: Record<string, unknown> = {
    ts: new Date().toISOString(),
    level,
    msg: redactString(message),
  };

  if (meta) {
    const { correlationId, ...rest } = meta;
    if (correlationId !== undefined) {
      payload.correlationId = redactString(correlationId);
    }
    if (Object.keys(rest).length > 0) {
      payload.meta = redactValue(rest, seen, 0);
    }
  }

  if (err !== undefined) {
    payload.err = redactValue(err, seen, 0);
  }

  const line = JSON.stringify(payload);
  if (level === "error") {
    // eslint-disable-next-line no-console
    console.error(line);
  } else if (level === "warn") {
    // eslint-disable-next-line no-console
    console.warn(line);
  } else {
    // eslint-disable-next-line no-console
    console.log(line);
  }
}

export function logDebug(message: string, meta?: LogMeta): void {
  emit("debug", message, meta);
}

export function logInfo(message: string, meta?: LogMeta): void {
  emit("info", message, meta);
}

export function logWarn(message: string, meta?: LogMeta): void {
  emit("warn", message, meta);
}

export function logError(message: string, err?: unknown, meta?: LogMeta): void {
  emit("error", message, meta, err);
}

/**
 * Posts an embed to APPLICATION_LOG_CHANNEL_ID. Accepts any guild text-based
 * channel (text, announcement, thread) and suppresses all mentions by default.
 * Never throws: Discord log delivery failures must not block DB writes.
 */
export async function postToLogChannel(
  client: Client,
  embed: EmbedBuilder,
  files?: { attachment: Buffer; name: string }[],
): Promise<boolean> {
  try {
    const channel = await client.channels.fetch(config.APPLICATION_LOG_CHANNEL_ID);
    if (!channel || !channel.isTextBased() || channel.isDMBased() || !("send" in channel)) {
      logError("APPLICATION_LOG_CHANNEL_ID does not resolve to a sendable guild text channel", undefined, {
        channelId: config.APPLICATION_LOG_CHANNEL_ID,
      });
      return false;
    }

    await channel.send({
      embeds: [embed],
      allowedMentions: { parse: [] },
      ...(files && files.length > 0 ? { files } : {}),
    });
    return true;
  } catch (err) {
    logError("Failed to deliver log message to Discord", err, {
      channelId: config.APPLICATION_LOG_CHANNEL_ID,
    });
    return false;
  }
}
