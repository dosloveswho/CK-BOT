import { supabase } from "./supabaseClient";

export class StaffActionsRepo {
  static async record(applicationId: string, staffId: string, staffUsername: string, action: string, reason?: string): Promise<void> {
    const { error } = await supabase.from("staff_actions").insert({
      application_id: applicationId,
      staff_id: staffId,
      staff_username: staffUsername,
      action,
      reason: reason ?? null,
    });
    if (error) throw new Error(`Failed to record staff action: ${error.message}`);
  }

  static async listForApplication(applicationId: string) {
    const { data, error } = await supabase
      .from("staff_actions")
      .select("*")
      .eq("application_id", applicationId)
      .order("created_at", { ascending: true });
    if (error) throw new Error(`Failed to list staff actions: ${error.message}`);
    return data ?? [];
  }
}

export class AgreementRepo {
  static async record(applicationId: string, userId: string, version: string, accepted: boolean): Promise<void> {
    const { error } = await supabase.from("agreement_acceptances").insert({
      application_id: applicationId,
      user_id: userId,
      agreement_version: version,
      accepted,
    });
    if (error) throw new Error(`Failed to record agreement decision: ${error.message}`);
  }
}
