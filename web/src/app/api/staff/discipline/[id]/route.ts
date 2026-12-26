import { applyRefreshedSessionCookie, requireStaff } from "@/lib/auth";
import {
  assertSameOrigin,
  enforceRateLimit,
  HttpError,
  jsonError,
  jsonOk,
  parseUuidParam,
} from "@/lib/security";
import { getSupabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: true });
    enforceRateLimit(`staff-discipline-del:${session.userId}`, 30, 60_000);

    const { id } = await context.params;
    const recordId = parseUuidParam(id, "Record ID");
    const supabase = getSupabaseAdmin();

    const { data, error } = await supabase
      .from("member_records")
      .delete()
      .eq("id", recordId)
      .select("id")
      .maybeSingle();

    if (error) {
      throw new Error(`DISCIPLINE_DELETE_FAILED:${error.code ?? "unknown"}`);
    }
    if (!data) {
      throw new HttpError(404, "RECORD_NOT_FOUND", "Member record not found.");
    }

    const response = jsonOk({ ok: true, deletedId: data.id as string });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to delete member record.");
  }
}
