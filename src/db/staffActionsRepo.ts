import { supabase, formatSupabaseError } from "./supabaseClient";
import { AgreementAcceptanceRow, StaffActionRow, StaffActionType } from "../types";

const PAGE_SIZE = 500;

export class StaffActionsRepo {
  static async record(
    applicationId: string,
    staffId: string,
    staffUsername: string | null,
    action: StaffActionType,
    reason?: string | null,
    metadata: Record<string, unknown> = {},
  ): Promise<void> {
    const { error } = await supabase.from("staff_actions").insert({
      application_id: applicationId,
      staff_id: staffId,
      staff_username: staffUsername,
      action,
      reason: reason ?? null,
      metadata,
    });
    if (error) throw formatSupabaseError("Failed to record staff action", error);
  }

  /** Paginated list of audit actions for an application in chronological order. */
  static async listForApplication(applicationId: string): Promise<StaffActionRow[]> {
    const rows: StaffActionRow[] = [];
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await supabase
        .from("staff_actions")
        .select("*")
        .eq("application_id", applicationId)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, from + PAGE_SIZE - 1);

      if (error) throw formatSupabaseError("Failed to list staff actions", error);
      const batch = (data as StaffActionRow[]) ?? [];
      rows.push(...batch);
      if (batch.length < PAGE_SIZE) break;
    }
    return rows;
  }
}

export class AgreementRepo {
  static async record(
    applicationId: string,
    userId: string,
    version: string,
    accepted: boolean,
    timestampIso?: string,
  ): Promise<void> {
    const { error } = await supabase.from("agreement_acceptances").insert({
      application_id: applicationId,
      user_id: userId,
      agreement_version: version,
      accepted,
      accepted_at: timestampIso ?? new Date().toISOString(),
    });
    if (error) throw formatSupabaseError("Failed to record agreement decision", error);
  }

  static async listForApplication(applicationId: string): Promise<AgreementAcceptanceRow[]> {
    const rows: AgreementAcceptanceRow[] = [];
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await supabase
        .from("agreement_acceptances")
        .select("*")
        .eq("application_id", applicationId)
        .order("accepted_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, from + PAGE_SIZE - 1);

      if (error) throw formatSupabaseError("Failed to list agreement decisions", error);
      const batch = (data as AgreementAcceptanceRow[]) ?? [];
      rows.push(...batch);
      if (batch.length < PAGE_SIZE) break;
    }
    return rows;
  }

  static async getLatestForUser(userId: string, version?: string): Promise<AgreementAcceptanceRow | null> {
    let query = supabase
      .from("agreement_acceptances")
      .select("*")
      .eq("user_id", userId)
      .order("accepted_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(1);

    if (version !== undefined) {
      query = query.eq("agreement_version", version);
    }

    const { data, error } = await query.maybeSingle();
    if (error) throw formatSupabaseError(`Failed to fetch latest agreement decision for ${userId}`, error);
    return (data as AgreementAcceptanceRow) ?? null;
  }
}
