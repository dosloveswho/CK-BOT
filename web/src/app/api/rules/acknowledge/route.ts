import { requireAuth } from "@/lib/auth";
import { assertSameOrigin, enforceRateLimit, jsonError, jsonOk } from "@/lib/security";
import { getPortalSettings } from "@/lib/settings";
import { getSupabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const session = await requireAuth(request);
    enforceRateLimit(`rules-ack:${session.userId}`, 10, 60_000);

    const settings = await getPortalSettings();
    const supabase = getSupabaseAdmin();
    const nowIso = new Date().toISOString();

    const { error } = await supabase
      .from("rules_acknowledgments")
      .upsert(
        {
          user_id: session.userId,
          username: session.username,
          rules_version: settings.rules_version,
          acknowledged_at: nowIso,
        },
        { onConflict: "user_id,rules_version" },
      );

    if (error) {
      throw new Error(`RULES_ACK_FAILED:${error.code ?? "unknown"}`);
    }

    return jsonOk({ ok: true, rulesVersion: settings.rules_version, acknowledgedAt: nowIso });
  } catch (err) {
    return jsonError(err, "Failed to acknowledge rules.");
  }
}
