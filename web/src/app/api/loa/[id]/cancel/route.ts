import { isMissingTableError } from "@/lib/audit";
import { requireAuth } from "@/lib/auth";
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

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    assertSameOrigin(request);
    const session = await requireAuth(request);
    enforceRateLimit(`loa-cancel:${session.userId}`, 15, 60_000);

    const { id: rawId } = await context.params;
    const id = parseUuidParam(rawId, "LOA Request ID");
    const supabase = getSupabaseAdmin();

    const { data, error } = await supabase
      .from("loa_requests")
      .update({ status: "CANCELLED" })
      .eq("id", id)
      .eq("user_id", session.userId)
      .in("status", ["PENDING", "APPROVED"])
      .select("id")
      .maybeSingle();

    if (error) {
      if (isMissingTableError(error)) {
        throw new HttpError(503, "MIGRATION_REQUIRED", "Migration 007 has not been applied yet.");
      }
      throw new Error(`LOA_CANCEL_FAILED:${error.code ?? "unknown"}`);
    }
    if (!data) {
      throw new HttpError(404, "LOA_NOT_FOUND", "Active leave of absence request not found.");
    }

    return jsonOk({ ok: true });
  } catch (err) {
    return jsonError(err, "Failed to cancel leave of absence request.");
  }
}
