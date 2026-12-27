import { recordAudit } from "@/lib/audit";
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
import type { StaffNoteResponse, StaffNoteRow } from "@/lib/types";
import { staffNoteSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: true });
    enforceRateLimit(`staff-note:${session.userId}`, 30, 60_000);

    const { id: rawId } = await context.params;
    const id = parseUuidParam(rawId, "Application ID");
    const { body } = await parseJsonBody(request, staffNoteSchema, 16_384);

    const supabase = getSupabaseAdmin();
    const { data: appRow, error: appError } = await supabase
      .from("applications")
      .select("id")
      .eq("id", id)
      .maybeSingle();

    if (appError) {
      throw new Error(`NOTE_APP_LOOKUP_FAILED:${appError.code ?? "unknown"}`);
    }

    if (!appRow) {
      throw new HttpError(404, "APPLICATION_NOT_FOUND", "Application not found.");
    }

    const { data: note, error: insertError } = await supabase
      .from("staff_notes")
      .insert({
        application_id: id,
        author_id: session.userId,
        author_username: session.username,
        body,
      })
      .select("*")
      .single();

    if (insertError) {
      throw new Error(`NOTE_INSERT_FAILED:${insertError.code ?? "unknown"}`);
    }

    await recordAudit({
      actorId: session.userId,
      actorUsername: session.username,
      action: "APP_NOTE_ADDED",
      targetLabel: id,
      details: { applicationId: id, noteId: (note as StaffNoteRow).id },
    });

    const response = jsonOk<StaffNoteResponse>(
      { note: note as StaffNoteRow },
      201,
    );
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to add staff note.");
  }
}
