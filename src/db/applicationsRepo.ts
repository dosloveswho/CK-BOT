import { supabase, formatSupabaseError } from "./supabaseClient";
import {
  ApplicationRow,
  ApplicationStatus,
  CreateApplicationWithTicketInput,
  CreateApplicationWithTicketResult,
} from "../types";

export class ApplicationsRepo {
  /** Create a new PENDING application shell (legacy/recreation path). */
  static async create(userId: string, username: string): Promise<ApplicationRow> {
    const { data, error } = await supabase
      .from("applications")
      .insert({ user_id: userId, username, status: "PENDING" as ApplicationStatus })
      .select()
      .single();

    if (error || !data) {
      throw formatSupabaseError("Failed to create application", error);
    }
    return data as ApplicationRow;
  }

  /** Atomically create an application + ticket (+ optional agreement audit) and clear any step-1 draft. */
  static async createWithTicket(input: CreateApplicationWithTicketInput): Promise<CreateApplicationWithTicketResult> {
    const { data, error } = await supabase.rpc("create_application_with_ticket", {
      p_user_id: input.userId,
      p_username: input.username,
      p_channel_id: input.channelId,
      p_ticket_number: input.ticketNumber,
      p_character_name: input.characterName,
      p_character_age: input.characterAge,
      p_ooc_age: input.oocAge,
      p_faction_experience: input.factionExperience,
      p_application_reason: input.applicationReason,
      p_recruiter: input.recruiter,
      p_server_experience: input.serverExperience,
      p_character_suitability: input.characterSuitability,
      p_signature: input.signature,
      p_agreement_version: input.agreementVersion ?? null,
      p_agreement_accepted: input.agreementAccepted,
      p_agreement_timestamp: input.agreementTimestampIso ?? new Date().toISOString(),
    });

    if (error || !data) {
      throw formatSupabaseError("Failed to atomically create application and ticket", error);
    }
    return data as CreateApplicationWithTicketResult;
  }

  static async getById(id: string): Promise<ApplicationRow | null> {
    const { data, error } = await supabase.from("applications").select("*").eq("id", id).maybeSingle();
    if (error) throw formatSupabaseError(`Failed to fetch application ${id}`, error);
    return (data as ApplicationRow) ?? null;
  }

  /** Any application for this user that is still actionable (PENDING). */
  static async findActiveByUser(userId: string): Promise<ApplicationRow | null> {
    const { data, error } = await supabase
      .from("applications")
      .select("*")
      .eq("user_id", userId)
      .eq("status", "PENDING")
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) throw formatSupabaseError(`Failed to check active applications for ${userId}`, error);
    return (data as ApplicationRow) ?? null;
  }

  /** Guarded: records acceptance only while PENDING and not yet accepted. Returns false on lost race. */
  static async markAgreementAccepted(applicationId: string, version: string, timestampIso: string): Promise<boolean> {
    const { data, error } = await supabase
      .from("applications")
      .update({
        agreement_accepted: true,
        agreement_version: version,
        agreement_timestamp: timestampIso,
      })
      .eq("id", applicationId)
      .eq("status", "PENDING")
      .eq("agreement_accepted", false)
      .select("id")
      .maybeSingle();

    if (error) throw formatSupabaseError("Failed to record agreement acceptance", error);
    return !!data;
  }

  /** Guarded: declines only while PENDING. Returns false if already decided. */
  static async markDeclined(applicationId: string): Promise<boolean> {
    const { data, error } = await supabase
      .from("applications")
      .update({ status: "DECLINED" as ApplicationStatus })
      .eq("id", applicationId)
      .eq("status", "PENDING")
      .select("id")
      .maybeSingle();

    if (error) throw formatSupabaseError("Failed to mark application declined", error);
    return !!data;
  }

  /** Atomically updates application agreement/decline state and inserts audit rows via RPC. */
  static async recordAgreementDecision(
    applicationId: string,
    userId: string,
    username: string,
    version: string,
    accepted: boolean,
    timestampIso?: string,
  ): Promise<boolean> {
    const { data, error } = await supabase.rpc("record_agreement_decision", {
      p_application_id: applicationId,
      p_user_id: userId,
      p_username: username,
      p_version: version,
      p_accepted: accepted,
      p_timestamp: timestampIso ?? new Date().toISOString(),
    });

    if (error) throw formatSupabaseError("Failed to record agreement decision", error);
    return Boolean(data);
  }

  /**
   * Atomically reopens a DECLINED application back to PENDING, clearing stale
   * review fields and recording a REOPENED audit entry. Cannot reopen
   * ORPHANED/APPROVED/REJECTED/CK applications.
   */
  static async reopenDeclined(
    applicationId: string,
    options: { resetAgreement: boolean; actorId: string; actorUsername: string },
  ): Promise<boolean> {
    const { data, error } = await supabase.rpc("reopen_declined_application", {
      p_application_id: applicationId,
      p_reset_agreement: options.resetAgreement,
      p_actor_id: options.actorId,
      p_actor_username: options.actorUsername,
    });

    if (error) throw formatSupabaseError("Failed to reopen declined application", error);
    return Boolean(data);
  }

  /**
   * Marks an orphaned PENDING application as ORPHANED (distinct from applicant DECLINED).
   * Returns true if the row transitioned from PENDING to ORPHANED.
   */
  static async markOrphaned(applicationId: string, note: string, actorId = "system:orphan-cleanup"): Promise<boolean> {
    const { data, error } = await supabase
      .from("applications")
      .update({
        status: "ORPHANED" as ApplicationStatus,
        rejection_reason: note,
        reviewed_by: "system",
        reviewed_at: new Date().toISOString(),
      })
      .eq("id", applicationId)
      .eq("status", "PENDING")
      .select("id")
      .maybeSingle();

    if (error) throw formatSupabaseError("Failed to mark application orphaned", error);
    if (!data) return false;

    const { error: auditError } = await supabase.from("staff_actions").insert({
      application_id: applicationId,
      staff_id: actorId,
      staff_username: "system",
      action: "ORPHANED",
      reason: note,
      metadata: { prev_status: "PENDING", new_status: "ORPHANED" },
    });
    if (auditError) throw formatSupabaseError("Failed to audit orphaned application", auditError);
    return true;
  }

  /**
   * Guarded form submission: only updates while PENDING and not yet submitted
   * (`character_name IS NULL`). Returns null if a concurrent transition won the race.
   */
  static async submitFormData(
    applicationId: string,
    fields: {
      characterName: string;
      discordUsername?: string | null;
      characterAge: number | null;
      oocAge: number | null;
      factionExperience: string;
      applicationReason: string;
      recruiter: string;
      serverExperience: string;
      characterSuitability: string;
      signature: string;
    },
  ): Promise<ApplicationRow | null> {
    const updatePayload: Record<string, unknown> = {
      character_name: fields.characterName,
      character_age: fields.characterAge,
      ooc_age: fields.oocAge,
      faction_experience: fields.factionExperience,
      application_reason: fields.applicationReason,
      recruiter: fields.recruiter,
      server_experience: fields.serverExperience,
      character_suitability: fields.characterSuitability,
      signature: fields.signature,
      submitted_at: new Date().toISOString(),
    };
    if (fields.discordUsername !== undefined) {
      updatePayload.discord_username = fields.discordUsername;
    }

    const { data, error } = await supabase
      .from("applications")
      .update(updatePayload)
      .eq("id", applicationId)
      .eq("status", "PENDING")
      .is("character_name", null)
      .select()
      .maybeSingle();

    if (error) {
      throw formatSupabaseError("Failed to save submitted application", error);
    }
    return (data as ApplicationRow) ?? null;
  }

  /** Atomically approve only if PENDING and agreement_accepted = true, recording staff_actions in the same transaction. */
  static async approve(
    applicationId: string,
    staffId: string,
    staffUsername: string,
    assignedRoleId: string,
    roleName: string,
  ): Promise<boolean> {
    const { data, error } = await supabase.rpc("approve_application", {
      p_application_id: applicationId,
      p_staff_id: staffId,
      p_staff_username: staffUsername,
      p_role_id: assignedRoleId,
      p_role_name: roleName,
    });

    if (error) throw formatSupabaseError("Failed to approve application", error);
    return Boolean(data);
  }

  /** Atomically reject only if PENDING, recording staff_actions in the same transaction. */
  static async reject(applicationId: string, staffId: string, staffUsername: string, reason: string): Promise<boolean> {
    const { data, error } = await supabase.rpc("reject_application", {
      p_application_id: applicationId,
      p_staff_id: staffId,
      p_staff_username: staffUsername,
      p_reason: reason,
    });

    if (error) throw formatSupabaseError("Failed to reject application", error);
    return Boolean(data);
  }

  /** Atomically CK an APPROVED application, recording staff_actions in the same transaction. */
  static async markCk(applicationId: string, staffId: string, staffUsername: string, reason: string): Promise<boolean> {
    const { data, error } = await supabase.rpc("ck_application", {
      p_application_id: applicationId,
      p_staff_id: staffId,
      p_staff_username: staffUsername,
      p_reason: reason,
    });

    if (error) throw formatSupabaseError("Failed to CK application", error);
    return Boolean(data);
  }

  /** Soft-delete and scrub PII while preserving audit/CK records and agreement acceptances. */
  static async anonymize(applicationId: string, staffId: string, staffUsername: string, reason = "PII anonymization requested"): Promise<boolean> {
    const { data, error } = await supabase.rpc("anonymize_application", {
      p_application_id: applicationId,
      p_staff_id: staffId,
      p_staff_username: staffUsername,
      p_reason: reason,
    });

    if (error) throw formatSupabaseError("Failed to anonymize application", error);
    return Boolean(data);
  }
}
