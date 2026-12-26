import { getSupabaseAdmin } from "./supabase";
import type { PortalSettingsRow } from "./types";

export const DEFAULT_PORTAL_SETTINGS: PortalSettingsRow = {
  id: 1,
  recruitment_open: true,
  recruitment_closed_message:
    "Applications are currently closed. Check back soon or contact faction staff in Discord.",
  reject_cooldown_days: 0,
  ck_cooldown_days: 0,
  public_roster_enabled: false,
  banner_url: null,
  tagline: null,
  faq_text: null,
  rules_version: "v1.0",
  rules_body: "",
  divisions_json: [],
  updated_by: null,
  updated_by_username: null,
  updated_at: new Date(0).toISOString(),
};

/** Loads singleton portal_settings row, returning safe defaults if table isn't migrated yet. */
export async function getPortalSettings(): Promise<PortalSettingsRow> {
  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("portal_settings")
      .select("*")
      .eq("id", 1)
      .maybeSingle();

    if (error || !data) return DEFAULT_PORTAL_SETTINGS;
    const row = data as PortalSettingsRow;
    return {
      ...DEFAULT_PORTAL_SETTINGS,
      ...row,
      divisions_json: Array.isArray(row.divisions_json) ? row.divisions_json : [],
    };
  } catch {
    return DEFAULT_PORTAL_SETTINGS;
  }
}

export function isSafeHttpsUrl(raw?: string | null): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function csvEscapeCell(value: unknown): string {
  const str = value === null || value === undefined ? "" : String(value);
  // Neutralize spreadsheet formula injection (=, +, -, @, tab, CR).
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}
