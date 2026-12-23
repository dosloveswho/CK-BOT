export type ApplicationStatus = "PENDING" | "APPROVED" | "REJECTED" | "DECLINED" | "CK" | "ORPHANED";
export type TicketStatus = "OPEN" | "CLOSING" | "CLOSED";
export type StaffActionType =
  | "APPROVED"
  | "REJECTED"
  | "CK"
  | "CLOSED"
  | "REOPENED"
  | "RECREATED"
  | "ORPHANED"
  | "AGREEMENT_ACCEPTED"
  | "AGREEMENT_DECLINED"
  | "CLOSE_CANCELLED"
  | "ANONYMIZED";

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
  submitted_at: string | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface TicketRow {
  id: string;
  ticket_number: number;
  channel_id: string;
  applicant_id: string;
  application_id: string | null;
  status: TicketStatus;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
  closed_by: string | null;
  pending_delete_at: string | null;
  transcript_url: string | null;
  transcript_storage_path: string | null;
  transcript_message_count: number | null;
  transcript_size_bytes: number | null;
}

export interface StaffActionRow {
  id: string;
  application_id: string;
  staff_id: string;
  staff_username: string | null;
  action: StaffActionType;
  reason: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface AgreementAcceptanceRow {
  id: string;
  application_id: string;
  user_id: string;
  agreement_version: string;
  accepted: boolean;
  accepted_at: string;
}

export interface ApplicationDraftRow {
  user_id: string;
  username: string;
  character_name: string;
  character_age: number | null;
  ooc_age: number | null;
  faction_experience: string;
  channel_id: string | null;
  agreement_message_id: string | null;
  expires_at: string;
  created_at: string;
  updated_at: string;
}

export interface Step1DraftData {
  username: string;
  characterName: string;
  characterAge: number;
  oocAge: number;
  factionExperience: string;
  channelId?: string | null;
  agreementMessageId?: string | null;
}

export interface CreateApplicationWithTicketInput {
  userId: string;
  username: string;
  channelId: string;
  ticketNumber: number;
  characterName: string;
  characterAge: number;
  oocAge: number;
  factionExperience: string;
  applicationReason: string;
  recruiter: string;
  serverExperience: string;
  characterSuitability: string;
  signature: string;
  agreementVersion?: string | null;
  agreementAccepted: boolean;
  agreementTimestampIso?: string;
}

export interface CreateApplicationWithTicketResult {
  application: ApplicationRow;
  ticket: TicketRow;
}

export interface CloseTicketMetadata {
  transcriptUrl?: string | null;
  transcriptStoragePath?: string | null;
  transcriptMessageCount?: number | null;
  transcriptSizeBytes?: number | null;
  pendingDeleteAt?: string | null;
}
