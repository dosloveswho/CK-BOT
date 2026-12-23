import { NextResponse } from "next/server";
import { getOAuthStateTtlMs, setOAuthStateCookie } from "@/lib/auth";
import { randomNonce, signOAuthState } from "@/lib/crypto";
import { buildDiscordAuthorizeUrl } from "@/lib/discord";
import { getEnv } from "@/lib/env";
import { enforceRateLimit, getClientIp, jsonError, sanitizeNextPath } from "@/lib/security";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const ip = getClientIp(request);
    enforceRateLimit(`oauth-login:${ip}`, 20, 60_000);

    const env = getEnv();
    const url = new URL(request.url);
    const nextPath = sanitizeNextPath(url.searchParams.get("next"), "/apply");

    const signedState = signOAuthState(
      {
        nonce: randomNonce(24),
        next: nextPath,
        exp: Date.now() + getOAuthStateTtlMs(),
      },
      env.SESSION_SECRET,
    );

    const authorizeUrl = buildDiscordAuthorizeUrl(signedState);
    const response = NextResponse.redirect(authorizeUrl, { status: 302 });
    response.headers.set("Cache-Control", "no-store");
    setOAuthStateCookie(response, signedState);
    return response;
  } catch (err) {
    return jsonError(err, "Unable to start Discord sign-in.");
  }
}
