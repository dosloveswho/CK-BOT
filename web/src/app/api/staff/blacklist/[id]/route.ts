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
    enforceRateLimit(`staff-blacklist-del:${session.userId}`, 20, 60_000);

    const { id: rawId } = await context.params;
    const id = parseUuidParam(rawId, "Blacklist ID");
    const supabase = getSupabaseAdmin();

    const { data, error } = await supabase
      .from("blacklist")
      .delete()
      .eq("id", id)
      .select("id")
      .maybeSingle();

    if (error) {
      throw new Error(`BLACKLIST_DELETE_FAILED:${error.code ?? "unknown"}`);
    }
    if (!data) {
      throw new HttpError(404, "BLACKLIST_NOT_FOUND", "Blacklist entry not found.");
    }

    const response = jsonOk({ ok: true });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to remove blacklist entry.");
  }
}
