export type ApplicationStatus = "PENDING" | "APPROVED" | "REJECTED" | "DECLINED" | "CK";
export type TicketStatus = "OPEN" | "CLOSED";

export interface ApplicationRow {
  id: string;
  user_id: string;
  username: string;
  character_name: string | null;
  discord_username: string | null;
  character_age: number | null;
  ooc_age: number | null;
  faction_experience: string | null;
  application_reason: string | null;
  recruiter: string | null;
  server_experience: string | null;
  character_suitability: string | null;
  signature: string | null;
  agreement_accepted: boolean;
  agreement_timestamp: string | null;
  agreement_version: string | null;
  status: ApplicationStatus;
  rejection_reason: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  assigned_role_id: string | null;
  ck_reason: string | null;
  ck_by: string | null;
  ck_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface TicketRow {
  id: string;
  channel_id: string;
  applicant_id: string;
  application_id: string | null;
  status: TicketStatus;
  created_at: string;
  closed_at: string | null;
  closed_by: string | null;
  transcript_url: string | null;
}

export interface StaffActionRow {
  id: string;
  application_id: string | null;
  staff_id: string;
  staff_username: string | null;
  action: string;
  reason: string | null;
  created_at: string;
}

export interface AgreementAcceptanceRow {
  id: string;
  application_id: string | null;
  user_id: string;
  agreement_version: string;
  accepted: boolean;
  accepted_at: string;
}

export interface PersonalInfoModalResult {
  characterName: string;
  discordUsername: string;
  characterAge: string;
  oocAge: string;
  factionExperience: string;
}

export interface MembershipInfoModalResult {
  applicationReason: string;
  recruiter: string;
  serverExperience: string;
  characterSuitability: string;
  signature: string;
}
