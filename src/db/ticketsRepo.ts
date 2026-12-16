import { supabase } from "./supabaseClient";
import { TicketRow } from "../types";

export class TicketsRepo {
  static async create(channelId: string, applicantId: string, applicationId: string): Promise<TicketRow> {
    const { data, error } = await supabase
      .from("tickets")
      .insert({
        channel_id: channelId,
        applicant_id: applicantId,
        application_id: applicationId,
        status: "OPEN",
      })
      .select()
      .single();

    if (error || !data) {
      throw new Error(`Failed to create ticket record: ${error?.message ?? "unknown error"}`);
    }
    return data as TicketRow;
  }

  static async delete(channelId: string): Promise<void> {
    // Used only to clean up if something fails right after creation (orphan rollback).
    const { error } = await supabase.from("tickets").delete().eq("channel_id", channelId);
    if (error) throw new Error(`Failed to roll back ticket record: ${error.message}`);
  }

  static async getByChannelId(channelId: string): Promise<TicketRow | null> {
    const { data, error } = await supabase.from("tickets").select("*").eq("channel_id", channelId).maybeSingle();
    if (error) throw new Error(`Failed to fetch ticket for channel ${channelId}: ${error.message}`);
    return (data as TicketRow) ?? null;
  }

  static async findActiveByApplicant(applicantId: string): Promise<TicketRow | null> {
    const { data, error } = await supabase
      .from("tickets")
      .select("*")
      .eq("applicant_id", applicantId)
      .eq("status", "OPEN")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) throw new Error(`Failed to check active tickets for ${applicantId}: ${error.message}`);
    return (data as TicketRow) ?? null;
  }

  static async getAllOpen(): Promise<TicketRow[]> {
    const { data, error } = await supabase.from("tickets").select("*").eq("status", "OPEN");
    if (error) throw new Error(`Failed to fetch open tickets: ${error.message}`);
    return (data as TicketRow[]) ?? [];
  }

  /** Atomically close only if currently OPEN. Returns false if already closed (idempotency guard). */
  static async close(channelId: string, closedBy: string, transcriptUrl: string | null): Promise<boolean> {
    const { data, error } = await supabase
      .from("tickets")
      .update({
        status: "CLOSED",
        closed_by: closedBy,
        closed_at: new Date().toISOString(),
        transcript_url: transcriptUrl,
      })
      .eq("channel_id", channelId)
      .eq("status", "OPEN")
      .select()
      .maybeSingle();

    if (error) throw new Error(`Failed to close ticket: ${error.message}`);
    return !!data;
  }

  /** Re-links a ticket to an application record (used by /resend when the original record was deleted). */
  static async setApplicationId(channelId: string, applicationId: string): Promise<void> {
    const { error } = await supabase.from("tickets").update({ application_id: applicationId }).eq("channel_id", channelId);
    if (error) throw new Error(`Failed to link application to ticket: ${error.message}`);
  }

  static async setTranscriptUrl(channelId: string, transcriptUrl: string): Promise<void> {
    const { error } = await supabase.from("tickets").update({ transcript_url: transcriptUrl }).eq("channel_id", channelId);
    if (error) throw new Error(`Failed to save transcript URL: ${error.message}`);
  }
}
