import { isMissingTableError, recordAudit } from "@/lib/audit";
import { applyRefreshedSessionCookie, requireStaff } from "@/lib/auth";
import {
  assertSameOrigin,
  enforceRateLimit,
  HttpError,
  jsonError,
  jsonOk,
  parseJsonBody,
} from "@/lib/security";
import { getPortalSettings } from "@/lib/settings";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { AnnouncementRow, AnnouncementsListResponse } from "@/lib/types";
import { createAnnouncementSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: false });
    const supabase = getSupabaseAdmin();

    const { data, error } = await supabase
      .from("announcements")
      .select("id,title,body,kind,pinned,created_by,created_by_username,discord_posted,created_at")
      .order("pinned", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(100);

    if (error) {
      if (isMissingTableError(error)) {
        const empty = jsonOk<AnnouncementsListResponse>({ items: [] });
        return applyRefreshedSessionCookie(empty, session, refreshed);
      }
      throw new Error(`STAFF_ANNOUNCEMENTS_LIST_FAILED:${error.code ?? "unknown"}`);
    }

    const response = jsonOk<AnnouncementsListResponse>({
      items: (data ?? []) as AnnouncementRow[],
    });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to load announcements.");
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: true });
    enforceRateLimit(`staff-announce:${session.userId}`, 15, 60_000);

    const input = await parseJsonBody(request, createAnnouncementSchema, 16_384);
    if (input.postToDiscord) {
      const settings = await getPortalSettings();
      if (!settings.announcement_channel_id) {
        throw new HttpError(
          400,
          "ANNOUNCEMENT_CHANNEL_UNSET",
          "Set an Announcement Channel ID in Staff → Settings before posting to Discord.",
        );
      }
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("announcements")
      .insert({
        title: input.title,
        body: input.body,
        kind: input.kind,
        pinned: input.pinned,
        created_by: session.userId,
        created_by_username: session.username,
        discord_posted: false,
      })
      .select("id,title,body,kind,pinned,created_by,created_by_username,discord_posted,created_at")
      .single();

    if (error) {
      if (isMissingTableError(error)) {
        throw new HttpError(503, "MIGRATION_REQUIRED", "Migration 007 has not been applied yet.");
      }
      throw new Error(`ANNOUNCEMENT_CREATE_FAILED:${error.code ?? "unknown"}`);
    }

    const row = data as AnnouncementRow;
    if (input.postToDiscord) {
      const { error: jobErr } = await supabase.from("bot_jobs").insert({
        application_id: null,
        role_request_id: null,
        job_type: "ANNOUNCEMENT_POST",
        status: "PENDING",
        requested_by: session.userId,
        payload: {
          announcement_id: row.id,
          title: row.title,
          body: row.body,
          kind: row.kind,
          staff_id: session.userId,
        },
      });
      if (jobErr) {
        // Best-effort rollback so no orphaned unposted announcement remains.
        const { error: rollbackErr } = await supabase
          .from("announcements")
          .delete()
          .eq("id", row.id);
        if (rollbackErr) {
          // eslint-disable-next-line no-console
          console.error(`[announcements] rollback delete failed (${rollbackErr.code ?? "unknown"})`);
        }
        throw new Error(`ANNOUNCEMENT_JOB_FAILED:${jobErr.code ?? "unknown"}`);
      }
    }

    await recordAudit({
      actorId: session.userId,
      actorUsername: session.username,
      action: "ANNOUNCEMENT_CREATED",
      targetLabel: row.title,
      details: { announcementId: row.id, kind: row.kind, pinned: row.pinned, postToDiscord: input.postToDiscord },
    });

    const response = jsonOk<{ item: AnnouncementRow }>({ item: row }, 201);
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to create announcement.");
  }
}
