import { supabase, formatSupabaseError } from "./supabaseClient";
import { CloseTicketMetadata, TicketRow } from "../types";

const PAGE_SIZE = 500;

export class TicketsRepo {
  /** Allocates the next sequential ticket number before creating the Discord channel. */
  static async allocateTicketNumber(): Promise<number> {
    const { data, error } = await supabase.rpc("allocate_ticket_number");
    if (error) throw formatSupabaseError("Failed to allocate ticket number", error);
    const num = Number(data);
    if (!Number.isSafeInteger(num) || num <= 0) {
      throw new Error(`Invalid ticket number returned by allocate_ticket_number: ${String(data)}`);
    }
    return num;
  }

  static async create(channelId: string, applicantId: string, applicationId: string, ticketNumber?: number): Promise<TicketRow> {
    const payload: Record<string, unknown> = {
      channel_id: channelId,
      applicant_id: applicantId,
      application_id: applicationId,
      status: "OPEN",
    };
    if (ticketNumber !== undefined) payload.ticket_number = ticketNumber;

    const { data, error } = await supabase.from("tickets").insert(payload).select().single();

    if (error || !data) {
      throw formatSupabaseError("Failed to create ticket record", error);
    }
    return data as TicketRow;
  }

  /** Used only to clean up if something fails right after creation (orphan rollback). */
  static async delete(channelId: string): Promise<void> {
    const { error } = await supabase.from("tickets").delete().eq("channel_id", channelId);
    if (error) throw formatSupabaseError("Failed to roll back ticket record", error);
  }

  static async getByChannelId(channelId: string): Promise<TicketRow | null> {
    const { data, error } = await supabase.from("tickets").select("*").eq("channel_id", channelId).maybeSingle();
    if (error) throw formatSupabaseError(`Failed to fetch ticket for channel ${channelId}`, error);
    return (data as TicketRow) ?? null;
  }

  static async findActiveByApplicant(applicantId: string): Promise<TicketRow | null> {
    const { data, error } = await supabase
      .from("tickets")
      .select("*")
      .eq("applicant_id", applicantId)
      .in("status", ["OPEN", "CLOSING"])
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) throw formatSupabaseError(`Failed to check active tickets for ${applicantId}`, error);
    return (data as TicketRow) ?? null;
  }

  /** Paginated fetch of all OPEN/CLOSING tickets (avoids PostgREST's 1000-row silent cap). */
  static async getAllOpen(): Promise<TicketRow[]> {
    const rows: TicketRow[] = [];
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await supabase
        .from("tickets")
        .select("*")
        .in("status", ["OPEN", "CLOSING"])
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, from + PAGE_SIZE - 1);

      if (error) throw formatSupabaseError("Failed to fetch open tickets", error);
      const batch = (data as TicketRow[]) ?? [];
      rows.push(...batch);
      if (batch.length < PAGE_SIZE) break;
    }
    return rows;
  }

  /** Atomically lock an OPEN ticket into CLOSING before generating/uploading its transcript. */
  static async beginClosing(ticketId: string): Promise<boolean> {
    const { data, error } = await supabase
      .from("tickets")
      .update({ status: "CLOSING" })
      .eq("id", ticketId)
      .eq("status", "OPEN")
      .select("id")
      .maybeSingle();

    if (error) throw formatSupabaseError("Failed to transition ticket to CLOSING", error);
    return !!data;
  }

  /** Revert a CLOSING ticket back to OPEN if transcript generation/upload fails. */
  static async cancelClosing(ticketId: string): Promise<boolean> {
    const { data, error } = await supabase
      .from("tickets")
      .update({ status: "OPEN" })
      .eq("id", ticketId)
      .eq("status", "CLOSING")
      .select("id")
      .maybeSingle();

    if (error) throw formatSupabaseError("Failed to revert ticket from CLOSING to OPEN", error);
    return !!data;
  }

  /** Atomically close only if currently OPEN or CLOSING. Returns false if already closed (idempotency guard). */
  static async close(channelId: string, closedBy: string, metadata: CloseTicketMetadata = {}): Promise<boolean> {
    const { data, error } = await supabase
      .from("tickets")
      .update({
        status: "CLOSED",
        closed_by: closedBy,
        closed_at: new Date().toISOString(),
        transcript_url: metadata.transcriptUrl ?? null,
        transcript_storage_path: metadata.transcriptStoragePath ?? null,
        transcript_message_count: metadata.transcriptMessageCount ?? null,
        transcript_size_bytes: metadata.transcriptSizeBytes ?? null,
        pending_delete_at: metadata.pendingDeleteAt ?? null,
      })
      .eq("channel_id", channelId)
      .in("status", ["OPEN", "CLOSING"])
      .select("id")
      .maybeSingle();

    if (error) throw formatSupabaseError("Failed to close ticket", error);
    return !!data;
  }

  /** Atomically close a ticket with a deleted Discord channel and mark its PENDING app ORPHANED. */
  static async markOrphanedByChannel(channelId: string, note: string, actorId = "system:channel-deleted"): Promise<boolean> {
    const { data, error } = await supabase.rpc("mark_ticket_orphaned", {
      p_channel_id: channelId,
      p_note: note,
      p_actor_id: actorId,
    });

    if (error) throw formatSupabaseError("Failed to mark ticket orphaned", error);
    return Boolean(data);
  }

  /** Clears the pending_delete_at marker only if currently set (idempotency guard against double Cancel Close). */
  static async clearPendingDelete(ticketId: string): Promise<boolean> {
    const { data, error } = await supabase
      .from("tickets")
      .update({ pending_delete_at: null })
      .eq("id", ticketId)
      .not("pending_delete_at", "is", null)
      .select("id")
      .maybeSingle();

    if (error) throw formatSupabaseError("Failed to clear pending_delete_at", error);
    return !!data;
  }

  /** Paginated lookup of closed tickets awaiting Discord channel deletion (used on startup sweep). */
  static async getClosedWithPendingDelete(): Promise<TicketRow[]> {
    const rows: TicketRow[] = [];
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await supabase
        .from("tickets")
        .select("*")
        .eq("status", "CLOSED")
        .not("pending_delete_at", "is", null)
        .order("pending_delete_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, from + PAGE_SIZE - 1);

      if (error) throw formatSupabaseError("Failed to fetch tickets pending deletion", error);
      const batch = (data as TicketRow[]) ?? [];
      rows.push(...batch);
      if (batch.length < PAGE_SIZE) break;
    }
    return rows;
  }

  /**
   * Re-links a ticket to an application record only if the ticket is active and
   * currently unlinked (prevents concurrent /resend overwrite races).
   */
  static async setApplicationId(channelId: string, applicationId: string): Promise<boolean> {
    const { data, error } = await supabase
      .from("tickets")
      .update({ application_id: applicationId })
      .eq("channel_id", channelId)
      .in("status", ["OPEN", "CLOSING"])
      .is("application_id", null)
      .select("id")
      .maybeSingle();

    if (error) throw formatSupabaseError("Failed to link application to ticket", error);
    return !!data;
  }

  static async setTranscriptUrl(channelId: string, transcriptUrl: string): Promise<boolean> {
    const { data, error } = await supabase
      .from("tickets")
      .update({ transcript_url: transcriptUrl })
      .eq("channel_id", channelId)
      .select("id")
      .maybeSingle();

    if (error) throw formatSupabaseError("Failed to save transcript URL", error);
    return !!data;
  }
}
