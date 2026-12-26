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

    const [appsRes, draftRes] = await Promise.all([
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

    const response = jsonOk<ApplicationMeResponse>({
      activeApplication,
      pastApplications,
      draft,
      agreementVersion: env.AGREEMENT_VERSION,
      isGuildMember: session.isGuildMember,
      hasFactionRole: Boolean(session.hasFactionRole),
    });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to load your applications.");
  }
}
