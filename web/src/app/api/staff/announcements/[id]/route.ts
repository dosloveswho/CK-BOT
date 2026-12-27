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
import type { AnnouncementRow } from "@/lib/types";
import { patchAnnouncementSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: true });
    enforceRateLimit(`staff-announce-patch:${session.userId}`, 30, 60_000);

    const { id: rawId } = await context.params;
    const id = parseUuidParam(rawId, "Announcement ID");
    const { pinned } = await parseJsonBody(request, patchAnnouncementSchema, 1_024);

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("announcements")
      .update({ pinned })
      .eq("id", id)
      .select("id,title,body,kind,pinned,created_by,created_by_username,discord_posted,created_at")
      .maybeSingle();

    if (error) {
      if (isMissingTableError(error)) {
        throw new HttpError(503, "MIGRATION_REQUIRED", "Migration 007 has not been applied yet.");
      }
      throw new Error(`ANNOUNCEMENT_PATCH_FAILED:${error.code ?? "unknown"}`);
    }
    if (!data) {
      throw new HttpError(404, "ANNOUNCEMENT_NOT_FOUND", "Announcement not found.");
    }

    const row = data as AnnouncementRow;
    await recordAudit({
      actorId: session.userId,
      actorUsername: session.username,
      action: "ANNOUNCEMENT_UPDATED",
      targetLabel: row.title,
      details: { announcementId: row.id, pinned: row.pinned },
    });

    const response = jsonOk<{ item: AnnouncementRow }>({ item: row });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to update announcement.");
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: true });
    enforceRateLimit(`staff-announce-del:${session.userId}`, 20, 60_000);

    const { id: rawId } = await context.params;
    const id = parseUuidParam(rawId, "Announcement ID");

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("announcements")
      .delete()
      .eq("id", id)
      .select("id,title")
      .maybeSingle();

    if (error) {
      if (isMissingTableError(error)) {
        throw new HttpError(503, "MIGRATION_REQUIRED", "Migration 007 has not been applied yet.");
      }
      throw new Error(`ANNOUNCEMENT_DELETE_FAILED:${error.code ?? "unknown"}`);
    }
    if (!data) {
      throw new HttpError(404, "ANNOUNCEMENT_NOT_FOUND", "Announcement not found.");
    }

    await recordAudit({
      actorId: session.userId,
      actorUsername: session.username,
      action: "ANNOUNCEMENT_DELETED",
      targetLabel: typeof data.title === "string" ? data.title : id,
      details: { announcementId: id },
    });

    const response = jsonOk({ ok: true });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to delete announcement.");
  }
}
