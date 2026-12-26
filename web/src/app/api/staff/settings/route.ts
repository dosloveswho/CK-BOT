import { z } from "zod";
import { applyRefreshedSessionCookie, requireStaff } from "@/lib/auth";
import {
  assertSameOrigin,
  enforceRateLimit,
  jsonError,
  jsonOk,
  parseJsonBody,
} from "@/lib/security";
import { getPortalSettings, isSafeHttpsUrl } from "@/lib/settings";
import { getSupabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";

const updateSettingsSchema = z.object({
  recruitment_open: z.boolean().optional(),
  recruitment_closed_message: z.string().trim().min(1).max(500).optional(),
  reject_cooldown_days: z.number().int().min(0).max(365).optional(),
  ck_cooldown_days: z.number().int().min(0).max(365).optional(),
  public_roster_enabled: z.boolean().optional(),
  banner_url: z
    .string()
    .nullable()
    .optional()
    .transform((v) => (v && v.trim().length > 0 ? v.trim() : null))
    .refine((v) => v === null || isSafeHttpsUrl(v), "Banner URL must start with https://"),
  tagline: z
    .string()
    .nullable()
    .optional()
    .transform((v) => (v && v.trim().length > 0 ? v.trim().slice(0, 300) : null)),
  faq_text: z
    .string()
    .nullable()
    .optional()
    .transform((v) => (v && v.trim().length > 0 ? v.trim().slice(0, 4000) : null)),
  rules_version: z.string().trim().min(1).max(32).optional(),
  rules_body: z.string().max(12_000).optional(),
});

export async function GET(request: Request) {
  try {
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: false });
    const settings = await getPortalSettings();
    const response = jsonOk({ settings });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to load settings.");
  }
}

export async function PATCH(request: Request) {
  try {
    assertSameOrigin(request);
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: true });
    enforceRateLimit(`staff-settings:${session.userId}`, 20, 60_000);

    const input = await parseJsonBody(request, updateSettingsSchema, 32_768);
    const supabase = getSupabaseAdmin();

    const { data, error } = await supabase
      .from("portal_settings")
      .upsert(
        {
          id: 1,
          ...input,
          updated_by: session.userId,
          updated_by_username: session.username,
        },
        { onConflict: "id" },
      )
      .select("*")
      .single();

    if (error) {
      throw new Error(`UPDATE_SETTINGS_FAILED:${error.code ?? "unknown"}`);
    }

    const response = jsonOk({ settings: data });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to save settings.");
  }
}
