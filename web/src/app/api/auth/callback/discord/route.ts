import { NextResponse } from "next/server";
import {
  clearOAuthStateCookie,
  createSessionPayload,
  readOAuthStateFromRequest,
  setSessionCookie,
} from "@/lib/auth";
import { timingSafeStringEqual } from "@/lib/crypto";
import {
  evaluateFactionRole,
  evaluateStaffRoles,
  exchangeCodeForToken,
  fetchDiscordUser,
  fetchGuildMember,
} from "@/lib/discord";
import { getEnv } from "@/lib/env";
import { enforceRateLimit, getClientIp, sanitizeNextPath } from "@/lib/security";

export const dynamic = "force-dynamic";

function redirectWithAuthError(appUrl: string, nextPath: string, errorCode: string): NextResponse {
  const safePath = sanitizeNextPath(nextPath, "/apply");
  const target = new URL(safePath, appUrl);
  target.searchParams.set("error", errorCode);
  const response = NextResponse.redirect(target.toString(), { status: 302 });
  response.headers.set("Cache-Control", "no-store");
  clearOAuthStateCookie(response);
  return response;
}

export async function GET(request: Request) {
  let appUrl: string;
  try {
    appUrl = getEnv().APP_URL;
  } catch {
    return NextResponse.json({ error: "Server configuration error." }, { status: 500 });
  }

  try {
    const ip = getClientIp(request);
    enforceRateLimit(`oauth-callback:${ip}`, 20, 60_000);
  } catch {
    return redirectWithAuthError(appUrl, "/apply", "rate_limited");
  }

  const url = new URL(request.url);
  const oauthError = url.searchParams.get("error");
  const code = url.searchParams.get("code");
  const returnedState = url.searchParams.get("state");

  const { raw: cookieState, verified: verifiedState } = readOAuthStateFromRequest(request);
  const fallbackNext = verifiedState ? sanitizeNextPath(verifiedState.next, "/apply") : "/apply";

  if (!cookieState || !verifiedState || !returnedState) {
    return redirectWithAuthError(appUrl, "/apply", "invalid_state");
  }

  if (!timingSafeStringEqual(cookieState, returnedState)) {
    return redirectWithAuthError(appUrl, "/apply", "invalid_state");
  }

  if (oauthError) {
    return redirectWithAuthError(appUrl, fallbackNext, "oauth_denied");
  }

  if (!code || code.length > 512) {
    return redirectWithAuthError(appUrl, fallbackNext, "missing_code");
  }

  try {
    const tokenData = await exchangeCodeForToken(code);
    const [profile, memberResult] = await Promise.all([
      fetchDiscordUser(tokenData.accessToken),
      fetchGuildMember(tokenData.accessToken),
    ]);

    if (!memberResult.ok) {
      return redirectWithAuthError(appUrl, fallbackNext, "discord_unavailable");
    }

    const isGuildMember = memberResult.isMember;
    const isStaff = isGuildMember ? evaluateStaffRoles(memberResult.roles) : false;
    const hasFactionRole = isGuildMember ? evaluateFactionRole(memberResult.roles) : false;

    const sessionPayload = createSessionPayload({
      userId: profile.id,
      username: profile.username,
      globalName: profile.globalName,
      avatar: profile.avatar,
      accessToken: tokenData.accessToken,
      tokenExpiresInSec: tokenData.expiresIn,
      isGuildMember,
      isStaff,
      hasFactionRole,
    });

    // If the logged-in member already holds an approved faction role and was heading to /apply, send them straight to /roles.
    const destinationPath =
      hasFactionRole && (fallbackNext === "/apply" || fallbackNext === "/") ? "/roles" : fallbackNext;
    const targetUrl = new URL(destinationPath, appUrl);
    const response = NextResponse.redirect(targetUrl.toString(), { status: 302 });
    response.headers.set("Cache-Control", "no-store");
    clearOAuthStateCookie(response);
    setSessionCookie(response, sessionPayload);
    return response;
  } catch (err) {
    const label = err instanceof Error ? err.message.split(":")[0] : "OAUTH_CALLBACK_ERROR";
    console.error(`[auth] callback failed (${label})`);
    return redirectWithAuthError(appUrl, fallbackNext, "oauth_failed");
  }
}
