import type { ApplicantApplicationView, ApplicationRow } from "./types";

export const APPLICANT_APPLICATION_COLUMNS = [
  "id",
  "user_id",
  "username",
  "character_name",
  "character_age",
  "ooc_age",
  "faction_experience",
  "application_reason",
  "recruiter",
  "server_experience",
  "character_suitability",
  "signature",
  "agreement_accepted",
  "agreement_timestamp",
  "agreement_version",
  "status",
  "rejection_reason",
  "ck_reason",
  "submitted_at",
  "reviewed_at",
  "ck_at",
  "created_at",
  "updated_at",
].join(",");

/**
 * Strips staff-only columns before returning an application record to an applicant.
 */
export function toApplicantApplicationView(
  row: Partial<ApplicationRow> & Pick<ApplicationRow, "id" | "user_id" | "username" | "status" | "agreement_accepted" | "created_at" | "updated_at">,
): ApplicantApplicationView {
  return {
    id: row.id,
    user_id: row.user_id,
    username: row.username,
    character_name: row.character_name ?? null,
    character_age: row.character_age ?? null,
    ooc_age: row.ooc_age ?? null,
    faction_experience: row.faction_experience ?? null,
    application_reason: row.application_reason ?? null,
    recruiter: row.recruiter ?? null,
    server_experience: row.server_experience ?? null,
    character_suitability: row.character_suitability ?? null,
    signature: row.signature ?? null,
    agreement_accepted: row.agreement_accepted,
    agreement_timestamp: row.agreement_timestamp ?? null,
    agreement_version: row.agreement_version ?? null,
    status: row.status,
    rejection_reason: row.rejection_reason ?? null,
    ck_reason: row.ck_reason ?? null,
    submitted_at: row.submitted_at ?? null,
    reviewed_at: row.reviewed_at ?? null,
    ck_at: row.ck_at ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export const DRAFT_COLUMNS =
  "user_id,username,character_name,character_age,ooc_age,faction_experience,expires_at,created_at,updated_at";
