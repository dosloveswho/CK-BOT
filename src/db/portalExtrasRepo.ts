import { supabase, formatSupabaseError } from "./supabaseClient";
import { AnnouncementRow } from "../types";

export class PortalExtrasRepo {
  static async getAnnouncementById(id: string): Promise<AnnouncementRow | null> {
    const { data, error } = await supabase
      .from("announcements")
      .select("id, title, body, kind, pinned, created_by, created_by_username, discord_posted, created_at")
      .eq("id", id)
      .maybeSingle();
    if (error) throw formatSupabaseError(`Failed to fetch announcement ${id}`, error);
    return (data as AnnouncementRow) ?? null;
  }

  static async markAnnouncementDiscordPosted(id: string): Promise<void> {
    const { error } = await supabase
      .from("announcements")
      .update({ discord_posted: true })
      .eq("id", id);
    if (error) throw formatSupabaseError(`Failed to mark announcement ${id} as posted`, error);
  }

  static async getAnnouncementChannelId(): Promise<string | null> {
    const { data, error } = await supabase
      .from("portal_settings")
      .select("announcement_channel_id")
      .eq("id", 1)
      .maybeSingle();
    if (error) throw formatSupabaseError("Failed to read portal_settings.announcement_channel_id", error);
    const raw = (data as { announcement_channel_id?: unknown } | null)?.announcement_channel_id;
    return typeof raw === "string" && raw.trim().length > 0 ? raw.trim() : null;
  }

  static async upsertRulesReminder(userId: string, rulesVersion: string): Promise<void> {
    const { error } = await supabase
      .from("rules_reminders")
      .upsert(
        {
          user_id: userId,
          rules_version: rulesVersion,
          last_reminded_at: new Date().toISOString(),
        },
        { onConflict: "user_id,rules_version" },
      );
    if (error) {
      throw formatSupabaseError(`Failed to upsert rules reminder for user ${userId}`, error);
    }
  }

  static async getDivisions(): Promise<
    Array<{
      id: string;
      name: string;
      color: string;
      discordRoleId?: string | null;
      mirrorDiscordRoleId?: string | null;
    }>
  > {
    const { data, error } = await supabase
      .from("portal_settings")
      .select("divisions_json")
      .eq("id", 1)
      .maybeSingle();
    if (error) throw formatSupabaseError("Failed to read portal_settings.divisions_json", error);
    const raw = (data as { divisions_json?: unknown } | null)?.divisions_json;
    return Array.isArray(raw) ? raw : [];
  }
}
