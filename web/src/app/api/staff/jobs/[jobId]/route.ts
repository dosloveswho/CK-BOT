import { applyRefreshedSessionCookie, requireStaff } from "@/lib/auth";
import { HttpError, jsonError, jsonOk, parseUuidParam } from "@/lib/security";
import { getSupabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ jobId: string }> },
) {
  try {
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: false });
    const { jobId: rawJobId } = await context.params;
    const jobId = parseUuidParam(rawJobId, "Job ID");

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("bot_jobs")
      .select("id,job_type,status,last_error,created_at,completed_at")
      .eq("id", jobId)
      .maybeSingle();

    if (error) {
      throw new Error(`JOB_STATUS_FETCH_FAILED:${error.code ?? "unknown"}`);
    }
    if (!data) {
      throw new HttpError(404, "JOB_NOT_FOUND", "Job not found.");
    }

    const response = jsonOk({ job: data });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to load job status.");
  }
}
