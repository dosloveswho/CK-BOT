import { unstable_cache } from "next/cache";
import { getSupabaseAdmin } from "./supabase";
import type { PortalSettingsRow } from "./types";

export const PORTAL_SETTINGS_CACHE_TAG = "portal-settings";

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
  announcement_channel_id: null,
  updated_by: null,
  updated_by_username: null,
  updated_at: new Date(0).toISOString(),
};

function normalizePortalSettingsRow(data: unknown): PortalSettingsRow {
  if (!data || typeof data !== "object") return DEFAULT_PORTAL_SETTINGS;
  const row = data as PortalSettingsRow;
  return {
    ...DEFAULT_PORTAL_SETTINGS,
    ...row,
    divisions_json: Array.isArray(row.divisions_json) ? row.divisions_json : [],
  };
}

async function fetchPortalSettingsDirect(): Promise<PortalSettingsRow> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("portal_settings")
    .select("*")
    .eq("id", 1)
    .maybeSingle();

  if (error) {
    throw new Error(`PORTAL_SETTINGS_FETCH_FAILED:${error.code ?? "unknown"}`);
  }
  return normalizePortalSettingsRow(data);
}

const getCachedPortalSettings = unstable_cache(
  fetchPortalSettingsDirect,
  ["portal-settings-v1"],
  {
    revalidate: 60,
    tags: [PORTAL_SETTINGS_CACHE_TAG],
  },
);

/**
 * Loads singleton portal_settings row with a 60s tagged Next.js cache.
 * Falls back safely to a direct query outside Next cache context, and returns
 * safe defaults if the table isn't migrated yet or a transient DB error occurs.
 * Transient errors are thrown inside unstable_cache so they never poison the cache.
 */
export async function getPortalSettings(): Promise<PortalSettingsRow> {
  try {
    return await getCachedPortalSettings();
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (message.startsWith("PORTAL_SETTINGS_FETCH_FAILED:")) {
      return DEFAULT_PORTAL_SETTINGS;
    }
    try {
      return await fetchPortalSettingsDirect();
    } catch {
      return DEFAULT_PORTAL_SETTINGS;
    }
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
