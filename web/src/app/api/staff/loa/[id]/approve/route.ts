import { isMissingTableError, recordAudit } from "@/lib/audit";
import { applyRefreshedSessionCookie, requireStaff } from "@/lib/auth";
import {
  assertSameOrigin,
  enforceRateLimit,
  HttpError,
  jsonError,
  jsonOk,
  parseJsonBody,
  parseUuidParam,
} from "@/lib/security";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { LoaRequestRow } from "@/lib/types";
import { loaDecisionNoteSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: true });
    enforceRateLimit(`staff-loa-approve:${session.userId}`, 20, 60_000);

    const { id: rawId } = await context.params;
    const id = parseUuidParam(rawId, "LOA Request ID");

    let note: string | null = null;
    const contentType = request.headers.get("content-type") ?? "";
    if (contentType.toLowerCase().includes("application/json")) {
      const parsed = await parseJsonBody(request, loaDecisionNoteSchema, 4_096);
      note = parsed.note ?? null;
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("loa_requests")
      .update({
        status: "APPROVED",
        reviewed_by: session.userId,
        reviewed_by_username: session.username,
        review_note: note,
        reviewed_at: new Date().toISOString(),
      })
      .eq("id", id)
      .eq("status", "PENDING")
      .select("id,user_id,username,start_date,end_date,reason,status,reviewed_by,reviewed_by_username,review_note,reviewed_at,created_at,updated_at")
      .maybeSingle();

    if (error) {
      if (isMissingTableError(error)) {
        throw new HttpError(503, "MIGRATION_REQUIRED", "Migration 007 has not been applied yet.");
      }
      throw new Error(`STAFF_LOA_APPROVE_FAILED:${error.code ?? "unknown"}`);
    }
    if (!data) {
      throw new HttpError(409, "INVALID_STATUS", "LOA request not found or already decided.");
    }

    const row = data as LoaRequestRow;
    const { error: jobErr } = await supabase.from("bot_jobs").insert({
      application_id: null,
      role_request_id: null,
      job_type: "LOA_NOTIFY",
      status: "PENDING",
      requested_by: session.userId,
      payload: {
        user_id: row.user_id,
        decision: "APPROVED",
        start_date: row.start_date,
        end_date: row.end_date,
        note,
        staff_id: session.userId,
      },
    });
    if (jobErr) {
      throw new Error(`LOA_NOTIFY_JOB_FAILED:${jobErr.code ?? "unknown"}`);
    }

    await recordAudit({
      actorId: session.userId,
      actorUsername: session.username,
      action: "LOA_APPROVED",
      targetUserId: row.user_id,
      targetLabel: row.username,
      details: { loaId: row.id, startDate: row.start_date, endDate: row.end_date, hasNote: Boolean(note) },
    });

    const response = jsonOk({ ok: true, request: row });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to approve leave of absence.");
  }
}
