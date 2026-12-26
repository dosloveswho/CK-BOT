import {
  APPLICANT_APPLICATION_COLUMNS,
  DRAFT_COLUMNS,
  toApplicantApplicationView,
} from "@/lib/applications";
import {
  applyRefreshedSessionCookie,
  isRoleCacheStale,
  refreshSessionRoles,
  requireAuth,
} from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { jsonError, jsonOk } from "@/lib/security";
import { getPortalSettings } from "@/lib/settings";
import { getSupabaseAdmin } from "@/lib/supabase";
import type {
  ApplicationDraftRow,
  ApplicationMeResponse,
  ApplicationRow,
} from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    let session = await requireAuth(request);
    let refreshed = false;

    if (!session.isGuildMember || session.hasFactionRole === undefined || isRoleCacheStale(session)) {
      const refreshResult = await refreshSessionRoles(session);
      if (refreshResult.ok) {
        session = refreshResult.session;
        refreshed = true;
      }
    }

    const env = getEnv();
    const supabase = getSupabaseAdmin();
    const nowIso = new Date().toISOString();

    const [appsRes, draftRes, settings, blacklistRes] = await Promise.all([
      supabase
        .from("applications")
        .select(APPLICANT_APPLICATION_COLUMNS)
        .eq("user_id", session.userId)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(50),
      supabase
        .from("application_drafts")
        .select(DRAFT_COLUMNS)
        .eq("user_id", session.userId)
        .gt("expires_at", nowIso)
        .maybeSingle(),
      getPortalSettings(),
      supabase
        .from("blacklist")
        .select("reason,expires_at")
        .eq("user_id", session.userId)
        .limit(5),
    ]);

    if (appsRes.error) {
      throw new Error(`APPLICATIONS_ME_QUERY_FAILED:${appsRes.error.code ?? "unknown"}`);
    }
    if (draftRes.error) {
      throw new Error(`DRAFT_QUERY_FAILED:${draftRes.error.code ?? "unknown"}`);
    }

    const rows = (appsRes.data ?? []) as unknown as ApplicationRow[];
    const views = rows.map(toApplicantApplicationView);
    const activeApplication = views.find((app) => app.status === "PENDING") ?? null;
    const pastApplications = views.filter((app) => app.id !== activeApplication?.id);
    const draft = (draftRes.data as ApplicationDraftRow | null) ?? null;

    const nowMs = Date.now();
    const activeBlacklist = ((blacklistRes.data ?? []) as Array<{ reason: string; expires_at: string | null }>).find(
      (b) => !b.expires_at || Date.parse(b.expires_at) > nowMs,
    );

    let cooldownUntil: string | null = null;
    if (!activeApplication) {
      const latestRejected = views.find((a) => a.status === "REJECTED" && a.reviewed_at);
      const latestCk = views.find((a) => a.status === "CK" && a.ck_at);
      const candidates: number[] = [];
      if (latestRejected?.reviewed_at && settings.reject_cooldown_days > 0) {
        const until = Date.parse(latestRejected.reviewed_at) + settings.reject_cooldown_days * 86_400_000;
        if (until > nowMs) candidates.push(until);
      }
      if (latestCk?.ck_at && settings.ck_cooldown_days > 0) {
        const until = Date.parse(latestCk.ck_at) + settings.ck_cooldown_days * 86_400_000;
        if (until > nowMs) candidates.push(until);
      }
      if (candidates.length > 0) {
        cooldownUntil = new Date(Math.max(...candidates)).toISOString();
      }
    }

    const response = jsonOk<ApplicationMeResponse>({
      activeApplication,
      pastApplications,
      draft,
      agreementVersion: env.AGREEMENT_VERSION,
      isGuildMember: session.isGuildMember,
      hasFactionRole: Boolean(session.hasFactionRole),
      recruitmentOpen: settings.recruitment_open,
      recruitmentClosedMessage: settings.recruitment_closed_message,
      blockedReason: activeBlacklist?.reason ?? null,
      cooldownUntil,
    });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to load your applications.");
  }
}
