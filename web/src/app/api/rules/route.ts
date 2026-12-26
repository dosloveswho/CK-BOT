import { readSession } from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/security";
import { getPortalSettings } from "@/lib/settings";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { RulesMeResponse } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const [settings, session] = await Promise.all([getPortalSettings(), readSession(request)]);
    const supabase = getSupabaseAdmin();

    const [ackCountRes, userAckRes] = await Promise.all([
      supabase
        .from("rules_acknowledgments")
        .select("id", { count: "exact", head: true })
        .eq("rules_version", settings.rules_version),
      session
        ? supabase
            .from("rules_acknowledgments")
            .select("acknowledged_at")
            .eq("user_id", session.userId)
            .eq("rules_version", settings.rules_version)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ]);

    return jsonOk<RulesMeResponse>({
      rulesVersion: settings.rules_version,
      rulesBody: settings.rules_body,
      updatedAt: settings.updated_at,
      acknowledged: Boolean(userAckRes.data?.acknowledged_at),
      acknowledgedAt: userAckRes.data?.acknowledged_at ?? null,
      acknowledgedCount: ackCountRes.error ? 0 : (ackCountRes.count ?? 0),
    });
  } catch (err) {
    return jsonError(err, "Failed to load rules.");
  }
}
