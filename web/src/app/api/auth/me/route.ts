import {
  clearSessionCookie,
  isRoleCacheStale,
  readSession,
  refreshSessionRoles,
  setSessionCookie,
  toSessionUser,
} from "@/lib/auth";
import { getPublicAgreementVersion, getPublicFactionName } from "@/lib/env";
import { jsonOk } from "@/lib/security";
import type { AuthMeResponse } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const agreementVersion = getPublicAgreementVersion();
  const factionName = getPublicFactionName();

  const existing = await readSession(request);
  if (!existing) {
    return jsonOk<AuthMeResponse>({
      user: null,
      agreementVersion,
      factionName,
    });
  }

  if (!isRoleCacheStale(existing)) {
    return jsonOk<AuthMeResponse>({
      user: toSessionUser(existing),
      agreementVersion,
      factionName,
    });
  }

  // Refresh stale role cache; fail closed on staff privileges if Discord is unreachable.
  const refreshed = await refreshSessionRoles(existing);
  if (refreshed.ok) {
    const response = jsonOk<AuthMeResponse>({
      user: toSessionUser(refreshed.session),
      agreementVersion,
      factionName,
    });
    setSessionCookie(response, refreshed.session);
    return response;
  }

  if (refreshed.status === 401) {
    const response = jsonOk<AuthMeResponse>({
      user: null,
      agreementVersion,
      factionName,
    });
    clearSessionCookie(response);
    return response;
  }

  // Transient Discord outage: keep user identity visible but fail closed on isStaff.
  return jsonOk<AuthMeResponse>({
    user: {
      ...toSessionUser(existing),
      isStaff: false,
    },
    agreementVersion,
    factionName,
  });
}
