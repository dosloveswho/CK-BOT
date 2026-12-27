import { z } from "zod";
import { getEnv, SNOWFLAKE_RE } from "./env";

const DISCORD_API_BASE = "https://discord.com/api/v10";
const DISCORD_AUTHORIZE_URL = "https://discord.com/oauth2/authorize";
const DISCORD_FETCH_TIMEOUT_MS = 8_000;
const REQUIRED_SCOPES = ["identify", "guilds.members.read"] as const;

const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
  token_type: z.string().min(1),
  expires_in: z.number().positive(),
  scope: z.string().default(""),
});

const discordUserSchema = z.object({
  id: z.string().regex(SNOWFLAKE_RE),
  username: z.string().min(1),
  global_name: z.string().nullable().optional(),
  avatar: z.string().nullable().optional(),
});

const discordGuildMemberSchema = z.object({
  roles: z.array(z.string()).default([]),
  nick: z.string().nullable().optional(),
});

export interface DiscordUserProfile {
  id: string;
  username: string;
  globalName: string | null;
  avatar: string | null;
}

export type GuildMemberFetchResult =
  | { ok: true; isMember: true; roles: string[]; nick: string | null }
  | { ok: true; isMember: false; roles: []; nick: null }
  | { ok: false; status: number; retryable: boolean };

export function buildDiscordRedirectUri(): string {
  return `${getEnv().APP_URL}/api/auth/callback/discord`;
}

export function buildDiscordAuthorizeUrl(state: string): string {
  const env = getEnv();
  const params = new URLSearchParams({
    client_id: env.DISCORD_CLIENT_ID,
    response_type: "code",
    redirect_uri: buildDiscordRedirectUri(),
    scope: REQUIRED_SCOPES.join(" "),
    state,
  });
  return `${DISCORD_AUTHORIZE_URL}?${params.toString()}`;
}

export async function exchangeCodeForToken(
  code: string,
): Promise<{ accessToken: string; expiresIn: number; scope: string }> {
  const env = getEnv();
  const body = new URLSearchParams({
    client_id: env.DISCORD_CLIENT_ID,
    client_secret: env.DISCORD_CLIENT_SECRET,
    grant_type: "authorization_code",
    code,
    redirect_uri: buildDiscordRedirectUri(),
  });

  const response = await fetch(`${DISCORD_API_BASE}/oauth2/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: body.toString(),
    cache: "no-store",
    signal: AbortSignal.timeout(DISCORD_FETCH_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(`DISCORD_TOKEN_EXCHANGE_FAILED:${response.status}`);
  }

  const parsed = tokenResponseSchema.parse(await response.json());
  const grantedScopes = new Set(parsed.scope.split(/\s+/).filter(Boolean));
  for (const required of REQUIRED_SCOPES) {
    if (!grantedScopes.has(required)) {
      throw new Error(`DISCORD_MISSING_SCOPE:${required}`);
    }
  }

  return {
    accessToken: parsed.access_token,
    expiresIn: parsed.expires_in,
    scope: parsed.scope,
  };
}

export async function fetchDiscordUser(accessToken: string): Promise<DiscordUserProfile> {
  const response = await fetch(`${DISCORD_API_BASE}/users/@me`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json",
    },
    cache: "no-store",
    signal: AbortSignal.timeout(DISCORD_FETCH_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(`DISCORD_USER_FETCH_FAILED:${response.status}`);
  }

  const parsed = discordUserSchema.parse(await response.json());
  return {
    id: parsed.id,
    username: parsed.username,
    globalName: parsed.global_name ?? null,
    avatar: parsed.avatar ?? null,
  };
}

function parseRetryAfterMs(header: string | null, attempt: number): number {
  if (header) {
    const seconds = Number(header.trim());
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.min(2_500, Math.max(250, Math.ceil(seconds * 1000)));
    }
  }
  return Math.min(1_500, 400 * (attempt + 1));
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Fetches the authenticated user's guild member record via their OAuth2 `guilds.members.read` token.
 * Retries transient 429/5xx/network errors (honoring Discord Retry-After up to 2.5s).
 * Zero bot token (`DISCORD_TOKEN`) is used in Vercel.
 */
export async function fetchGuildMember(
  accessToken: string,
  guildId?: string,
): Promise<GuildMemberFetchResult> {
  const targetGuildId = guildId ?? getEnv().DISCORD_GUILD_ID;
  if (!SNOWFLAKE_RE.test(targetGuildId) || !accessToken) {
    return { ok: false, status: 400, retryable: false };
  }

  const MAX_ATTEMPTS = 3;
  let lastStatus = 503;

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(
        `${DISCORD_API_BASE}/users/@me/guilds/${targetGuildId}/member`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            Accept: "application/json",
          },
          cache: "no-store",
          signal: AbortSignal.timeout(DISCORD_FETCH_TIMEOUT_MS),
        },
      );

      if (response.status === 404) {
        return { ok: true, isMember: false, roles: [], nick: null };
      }

      if (response.status === 401) {
        return { ok: false, status: 401, retryable: false };
      }

      if (response.ok) {
        const parsed = discordGuildMemberSchema.parse(await response.json());
        return {
          ok: true,
          isMember: true,
          roles: parsed.roles,
          nick: parsed.nick ?? null,
        };
      }

      lastStatus = response.status;
      const retryable = response.status === 429 || response.status >= 500;
      const retryAfterHeader = response.headers.get("retry-after");
      console.warn(`[discord] fetchGuildMember non-OK (status=${response.status}, attempt=${attempt + 1})`);

      if (retryable && attempt < MAX_ATTEMPTS - 1) {
        await sleepMs(parseRetryAfterMs(retryAfterHeader, attempt));
        continue;
      }

      return { ok: false, status: response.status, retryable };
    } catch {
      lastStatus = 503;
      console.warn(`[discord] fetchGuildMember transient error (attempt=${attempt + 1})`);
      if (attempt < MAX_ATTEMPTS - 1) {
        await sleepMs(400 * (attempt + 1));
        continue;
      }
      return { ok: false, status: 503, retryable: true };
    }
  }

  return { ok: false, status: lastStatus, retryable: true };
}

export function evaluateStaffRoles(roles: string[]): boolean {
  const env = getEnv();
  const roleSet = new Set(roles);
  if (roleSet.has(env.VERIFIED_ROLE_ID)) return true;
  if (env.STAFF_ROLE_ID_2 && roleSet.has(env.STAFF_ROLE_ID_2)) return true;
  return false;
}

export function evaluateFactionRole(roles: string[]): boolean {
  const env = getEnv();
  const tracked = [...env.APPROVED_ROLE_IDS, ...env.DISPLAY_ONLY_ROLE_IDS];
  if (tracked.length === 0) return false;
  const roleSet = new Set(roles);
  return tracked.some((roleId) => roleSet.has(roleId));
}

export function buildDiscordAvatarUrl(
  userId: string,
  avatarHash: string | null,
  size: 64 | 128 | 256 = 128,
): string {
  const safeSize = size === 64 || size === 256 ? size : 128;
  if (avatarHash && /^[a-zA-Z0-9_]+$/.test(avatarHash)) {
    const ext = avatarHash.startsWith("a_") ? "gif" : "png";
    return `https://cdn.discordapp.com/avatars/${userId}/${avatarHash}.${ext}?size=${safeSize}`;
  }
  try {
    const defaultIndex = Number((BigInt(userId) >> 22n) % 6n);
    return `https://cdn.discordapp.com/embed/avatars/${defaultIndex}.png`;
  } catch {
    return "https://cdn.discordapp.com/embed/avatars/0.png";
  }
}
