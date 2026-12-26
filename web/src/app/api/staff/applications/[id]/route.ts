import { applyRefreshedSessionCookie, requireStaff } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { HttpError, jsonError, jsonOk, parseUuidParam } from "@/lib/security";
import { getSupabaseAdmin } from "@/lib/supabase";
import type {
  AgreementAcceptanceRow,
  ApplicationRow,
  BotJobRow,
  GuildRoleCacheRow,
  StaffActionRow,
  StaffApplicationDetailResponse,
  StaffNoteRow,
} from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { session, refreshed } = await requireStaff(request);
    const { id: rawId } = await context.params;
    const id = parseUuidParam(rawId, "Application ID");

    const env = getEnv();
    const supabase = getSupabaseAdmin();

    const { data: appData, error: appError } = await supabase
      .from("applications")
      .select("*")
      .eq("id", id)
      .maybeSingle();

    if (appError) {
      throw new Error(`STAFF_DETAIL_APP_FAILED:${appError.code ?? "unknown"}`);
    }

    if (!appData) {
      throw new HttpError(404, "APPLICATION_NOT_FOUND", "Application not found.");
    }

    const application = appData as ApplicationRow;
    const allowlistSet = new Set(env.APPROVED_ROLE_IDS);

    const [
      actionsRes,
      acceptancesRes,
      jobsRes,
      notesRes,
      rolesRes,
      otherAppsRes,
      historyCountRes,
    ] = await Promise.all([
      supabase
        .from("staff_actions")
        .select("*")
        .eq("application_id", id)
        .order("created_at", { ascending: false }),
      supabase
        .from("agreement_acceptances")
        .select("*")
        .eq("application_id", id)
        .order("accepted_at", { ascending: false }),
      supabase
        .from("bot_jobs")
        .select("*")
        .eq("application_id", id)
        .order("created_at", { ascending: false }),
      supabase
        .from("staff_notes")
        .select("*")
        .eq("application_id", id)
        .order("created_at", { ascending: true }),
      supabase
        .from("guild_roles_cache")
        .select("*")
        .eq("allowlisted", true)
        .order("position", { ascending: false })
        .order("name", { ascending: true }),
      supabase
        .from("applications")
        .select("id,user_id,username,character_name,status,submitted_at,reviewed_at,created_at,assigned_role_id,ck_at,rejection_reason,ck_reason")
        .eq("user_id", application.user_id)
        .neq("id", id)
        .order("created_at", { ascending: false })
        .limit(20),
      supabase
        .from("applications")
        .select("id", { count: "exact", head: true })
        .eq("user_id", application.user_id),
    ]);

    if (actionsRes.error) {
      throw new Error(`STAFF_DETAIL_ACTIONS_FAILED:${actionsRes.error.code ?? "unknown"}`);
    }
    if (acceptancesRes.error) {
      throw new Error(`STAFF_DETAIL_ACCEPTANCES_FAILED:${acceptancesRes.error.code ?? "unknown"}`);
    }
    if (jobsRes.error) {
      throw new Error(`STAFF_DETAIL_JOBS_FAILED:${jobsRes.error.code ?? "unknown"}`);
    }
    if (notesRes.error) {
      throw new Error(`STAFF_DETAIL_NOTES_FAILED:${notesRes.error.code ?? "unknown"}`);
    }
    if (rolesRes.error) {
      throw new Error(`STAFF_DETAIL_ROLES_FAILED:${rolesRes.error.code ?? "unknown"}`);
    }
    if (otherAppsRes.error) {
      throw new Error(`STAFF_DETAIL_HISTORY_FAILED:${otherAppsRes.error.code ?? "unknown"}`);
    }

    // Only expose roles currently present in APPROVED_ROLE_IDS (fail closed if empty).
    const cachedRoles = (rolesRes.data ?? []) as GuildRoleCacheRow[];
    const allowlistedRoles =
      allowlistSet.size === 0
        ? []
        : cachedRoles.filter((role) => allowlistSet.has(role.role_id));

    const response = jsonOk<StaffApplicationDetailResponse>({
      application,
      staffActions: (actionsRes.data ?? []) as StaffActionRow[],
      agreementAcceptances: (acceptancesRes.data ?? []) as AgreementAcceptanceRow[],
      botJobs: (jobsRes.data ?? []) as BotJobRow[],
      staffNotes: (notesRes.data ?? []) as StaffNoteRow[],
      allowlistedRoles,
      applicantHistoryCount: historyCountRes.count ?? 1,
      otherApplications: (otherAppsRes.data ?? []) as unknown as ApplicationRow[],
    });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to load application details.");
  }
}
