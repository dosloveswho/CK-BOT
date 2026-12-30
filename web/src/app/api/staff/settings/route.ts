import { revalidateTag } from "next/cache";
import { z } from "zod";
import { recordAudit } from "@/lib/audit";
import { applyRefreshedSessionCookie, requireStaff } from "@/lib/auth";
import { SNOWFLAKE_RE } from "@/lib/env";
import {
  assertSameOrigin,
  enforceRateLimit,
  jsonError,
  jsonOk,
  parseJsonBody,
} from "@/lib/security";
import { getPortalSettings, isSafeHttpsUrl, PORTAL_SETTINGS_CACHE_TAG } from "@/lib/settings";
import { getSupabaseAdmin } from "@/lib/supabase";

export const dynamic = "force-dynamic";

const divisionSchema = z.object({
  id: z
    .string()
    .trim()
    .min(1, "Division ID is required.")
    .max(40)
    .regex(/^[a-z0-9][a-z0-9-_]*$/i, "Division ID may only contain letters, numbers, dashes, and underscores."),
  name: z.string().trim().min(1, "Division name is required.").max(40, "Division name max 40 characters."),
  color: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/, "Color must be a 6-digit hex code (e.g. #d99a2b)."),
  discordRoleId: z
    .string()
    .nullable()
    .optional()
    .transform((v) => (v && v.trim().length > 0 ? v.trim() : null))
    .refine((v) => v === null || SNOWFLAKE_RE.test(v), "Primary Role ID must be a 17–20 digit snowflake."),
  mirrorDiscordRoleId: z
    .string()
    .nullable()
    .optional()
    .transform((v) => (v && v.trim().length > 0 ? v.trim() : null))
    .refine((v) => v === null || SNOWFLAKE_RE.test(v), "Secondary Role ID must be a 17–20 digit snowflake."),
});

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
  divisions_json: z
    .array(divisionSchema)
    .max(25, "Maximum 25 divisions.")
    .refine(
      (list) => new Set(list.map((d) => d.id.toLowerCase())).size === list.length,
      "Division IDs must be unique.",
    )
    .refine(
      (list) => new Set(list.map((d) => d.name.toLowerCase())).size === list.length,
      "Division names must be unique.",
    )
    .optional(),
  announcement_channel_id: z
    .string()
    .nullable()
    .optional()
    .transform((v) => (v && v.trim().length > 0 ? v.trim() : null))
    .refine((v) => v === null || SNOWFLAKE_RE.test(v), "Announcement Channel ID must be a 17–20 digit snowflake."),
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

    try {
      revalidateTag(PORTAL_SETTINGS_CACHE_TAG);
    } catch {
      // Ignore outside Next.js cache context.
    }

    await recordAudit({
      actorId: session.userId,
      actorUsername: session.username,
      action: "SETTINGS_UPDATED",
      targetLabel: "portal_settings",
      details: { fields: Object.keys(input) },
    });

    const normalized = {
      ...data,
      divisions_json: Array.isArray(data?.divisions_json) ? data.divisions_json : [],
    };
    const response = jsonOk({ settings: normalized });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to save settings.");
  }
}
