import { config } from "../config";
import { supabase, formatSupabaseError } from "./supabaseClient";
import { ApplicationDraftRow, Step1DraftData } from "../types";

export class DraftsRepo {
  static async saveDraft(userId: string, data: Step1DraftData, ttlHours = config.DRAFT_TTL_HOURS): Promise<ApplicationDraftRow> {
    const safeTtlHours = Number.isFinite(ttlHours) && ttlHours > 0 ? ttlHours : 24;
    const expiresAt = new Date(Date.now() + safeTtlHours * 3_600_000).toISOString();

    const { data: saved, error } = await supabase
      .from("application_drafts")
      .upsert(
        {
          user_id: userId,
          username: data.username,
          character_name: data.characterName,
          character_age: data.characterAge,
          ooc_age: data.oocAge,
          faction_experience: data.factionExperience,
          channel_id: data.channelId ?? null,
          agreement_message_id: data.agreementMessageId ?? null,
          expires_at: expiresAt,
        },
        { onConflict: "user_id" },
      )
      .select()
      .single();

    if (error || !saved) {
      throw formatSupabaseError("Failed to save application draft", error);
    }
    return saved as ApplicationDraftRow;
  }

  /** Returns the user's draft only if it has not expired. */
  static async getActiveDraft(userId: string): Promise<ApplicationDraftRow | null> {
    const { data, error } = await supabase
      .from("application_drafts")
      .select("*")
      .eq("user_id", userId)
      .gt("expires_at", new Date().toISOString())
      .maybeSingle();

    if (error) throw formatSupabaseError(`Failed to fetch draft for ${userId}`, error);
    return (data as ApplicationDraftRow) ?? null;
  }

  static async updateAgreementMessageId(userId: string, messageId: string): Promise<boolean> {
    const { data, error } = await supabase
      .from("application_drafts")
      .update({ agreement_message_id: messageId })
      .eq("user_id", userId)
      .gt("expires_at", new Date().toISOString())
      .select("user_id")
      .maybeSingle();

    if (error) throw formatSupabaseError("Failed to update draft agreement message ID", error);
    return !!data;
  }

  static async deleteDraft(userId: string): Promise<void> {
    const { error } = await supabase.from("application_drafts").delete().eq("user_id", userId);
    if (error) throw formatSupabaseError("Failed to delete application draft", error);
  }

  /** Removes expired drafts; returns number of deleted rows. */
  static async purgeExpired(): Promise<number> {
    const { data, error } = await supabase
      .from("application_drafts")
      .delete()
      .lte("expires_at", new Date().toISOString())
      .select("user_id");

    if (error) throw formatSupabaseError("Failed to purge expired drafts", error);
    return data?.length ?? 0;
  }
}
