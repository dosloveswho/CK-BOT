import { supabase } from "./supabaseClient";
import { ApplicationRow, ApplicationStatus } from "../types";

export class ApplicationsRepo {
  /** Create a new PENDING application shell as soon as a ticket is opened. */
  static async create(userId: string, username: string): Promise<ApplicationRow> {
    const { data, error } = await supabase
      .from("applications")
      .insert({ user_id: userId, username, status: "PENDING" as ApplicationStatus })
      .select()
      .single();

    if (error || !data) {
      throw new Error(`Failed to create application: ${error?.message ?? "unknown error"}`);
    }
    return data as ApplicationRow;
  }

  static async getById(id: string): Promise<ApplicationRow | null> {
    const { data, error } = await supabase.from("applications").select("*").eq("id", id).maybeSingle();
    if (error) throw new Error(`Failed to fetch application ${id}: ${error.message}`);
    return (data as ApplicationRow) ?? null;
  }

  /** Any application for this user that is still actionable (not approved/rejected/declined-closed). */
  static async findActiveByUser(userId: string): Promise<ApplicationRow | null> {
    const { data, error } = await supabase
      .from("applications")
      .select("*")
      .eq("user_id", userId)
      .in("status", ["PENDING"])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) throw new Error(`Failed to check active applications for ${userId}: ${error.message}`);
    return (data as ApplicationRow) ?? null;
  }

  static async markAgreementAccepted(applicationId: string, version: string, timestampIso: string): Promise<void> {
    const { error } = await supabase
      .from("applications")
      .update({
        agreement_accepted: true,
        agreement_version: version,
        agreement_timestamp: timestampIso,
      })
      .eq("id", applicationId);

    if (error) throw new Error(`Failed to record agreement acceptance: ${error.message}`);
  }

  static async markDeclined(applicationId: string): Promise<void> {
    const { error } = await supabase.from("applications").update({ status: "DECLINED" }).eq("id", applicationId);
    if (error) throw new Error(`Failed to mark application declined: ${error.message}`);
  }

  /**
   * Lets an applicant who declined the CK agreement change their mind (used by
   * /resend). Atomic: only flips DECLINED back to PENDING, so it can never
   * touch an approved/rejected/CK'd application. The agreement fields are
   * reset so clicking Agree again records a fresh acceptance; the earlier
   * decline stays in agreement_acceptances as history. Pass
   * `resetAgreement: false` if the form was already submitted, so the
   * original acceptance is kept. Returns false if the application was not
   * DECLINED any more.
   */
  static async reopenDeclined(applicationId: string, options: { resetAgreement: boolean }): Promise<boolean> {
    const { data, error } = await supabase
      .from("applications")
      .update({
        status: "PENDING" as ApplicationStatus,
        ...(options.resetAgreement ? { agreement_accepted: false, agreement_version: null, agreement_timestamp: null } : {}),
      })
      .eq("id", applicationId)
      .eq("status", "DECLINED")
      .select()
      .maybeSingle();

    if (error) throw new Error(`Failed to reopen declined application: ${error.message}`);
    return !!data;
  }

  /**
   * Used only for self-healing: when a ticket's Discord channel was deleted
   * outside the bot (so the applicant can never reach it again), this closes
   * out the orphaned application instead of leaving it PENDING forever, which
   * would otherwise permanently block that user from starting a new one.
   * Only applies while still PENDING, so it never overwrites a real decision.
   */
  static async markOrphaned(applicationId: string, note: string): Promise<void> {
    const { error } = await supabase
      .from("applications")
      .update({
        status: "DECLINED",
        rejection_reason: note,
        reviewed_by: "system",
        reviewed_at: new Date().toISOString(),
      })
      .eq("id", applicationId)
      .eq("status", "PENDING");
    if (error) throw new Error(`Failed to mark application orphaned: ${error.message}`);
  }

  static async submitFormData(
    applicationId: string,
    fields: {
      characterName: string;
      discordUsername: string;
      characterAge: number | null;
      oocAge: number | null;
      factionExperience: string;
      applicationReason: string;
      recruiter: string;
      serverExperience: string;
      characterSuitability: string;
      signature: string;
    },
  ): Promise<ApplicationRow> {
    const { data, error } = await supabase
      .from("applications")
      .update({
        character_name: fields.characterName,
        discord_username: fields.discordUsername,
        character_age: fields.characterAge,
        ooc_age: fields.oocAge,
        faction_experience: fields.factionExperience,
        application_reason: fields.applicationReason,
        recruiter: fields.recruiter,
        server_experience: fields.serverExperience,
        character_suitability: fields.characterSuitability,
        signature: fields.signature,
        status: "PENDING",
      })
      .eq("id", applicationId)
      .select()
      .single();

    if (error || !data) {
      throw new Error(`Failed to save submitted application: ${error?.message ?? "unknown error"}`);
    }
    return data as ApplicationRow;
  }

  /** Atomically approve only if currently PENDING. Returns false if it was already decided (prevents double-approve races). */
  static async approve(applicationId: string, staffId: string, staffUsername: string, assignedRoleId: string): Promise<boolean> {
    const { data, error } = await supabase
      .from("applications")
      .update({
        status: "APPROVED",
        reviewed_by: staffId,
        reviewed_at: new Date().toISOString(),
        assigned_role_id: assignedRoleId,
      })
      .eq("id", applicationId)
      .eq("status", "PENDING")
      .select()
      .maybeSingle();

    if (error) throw new Error(`Failed to approve application: ${error.message}`);
    void staffUsername;
    return !!data;
  }

  /** Atomically reject only if currently PENDING. Returns false if already decided. */
  static async reject(applicationId: string, staffId: string, reason: string): Promise<boolean> {
    const { data, error } = await supabase
      .from("applications")
      .update({
        status: "REJECTED",
        reviewed_by: staffId,
        reviewed_at: new Date().toISOString(),
        rejection_reason: reason,
      })
      .eq("id", applicationId)
      .eq("status", "PENDING")
      .select()
      .maybeSingle();

    if (error) throw new Error(`Failed to reject application: ${error.message}`);
    return !!data;
  }

  /** Atomically Character-Kill a member only if their application is currently APPROVED. Returns false if someone else already CK'd/changed it. */
  static async markCk(applicationId: string, staffId: string, reason: string): Promise<boolean> {
    const { data, error } = await supabase
      .from("applications")
      .update({
        status: "CK",
        ck_by: staffId,
        ck_at: new Date().toISOString(),
        ck_reason: reason,
      })
      .eq("id", applicationId)
      .eq("status", "APPROVED")
      .select()
      .maybeSingle();

    if (error) throw new Error(`Failed to CK application: ${error.message}`);
    return !!data;
  }
}
