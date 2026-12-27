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
  | "ANONYMIZED"
  | "PROMOTED"
  | "ROLE_REQUEST_APPROVED"
  | "ROLE_REQUEST_REJECTED";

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
  interview_thread_id?: string | null;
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

export type BotJobType =
  | "NOTIFY_SUBMITTED"
  | "APPROVE_SYNC"
  | "REJECT_SYNC"
  | "CK_SYNC"
  | "OPEN_INTERVIEW"
  | "ROLE_REQUEST_NOTIFY"
  | "ROLE_CHANGE_SYNC"
  | "DIRECT_ROLE_SYNC"
  | "DIRECT_CK_SYNC"
  | "FORCE_ROSTER_SYNC"
  | "DISCIPLINE_DM"
  | "DIVISION_ROLE_SYNC"
  | "ANNOUNCEMENT_POST"
  | "RULES_REMINDER_DM"
  | "LOA_NOTIFY";
export type BotJobStatus = "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED";
export type RoleRequestStatus = "PENDING" | "APPROVED" | "REJECTED";

export interface RoleRequestRow {
  id: string;
  user_id: string;
  username: string;
  application_id: string | null;
  current_role_id: string | null;
  current_role_name: string | null;
  requested_role_id: string;
  requested_role_name: string;
  reason: string;
  status: RoleRequestStatus;
  reviewed_by: string | null;
  reviewed_by_username: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  created_at: string;
  updated_at: string;
}

export interface BotJobRow {
  id: string;
  application_id: string | null;
  role_request_id?: string | null;
  job_type: BotJobType;
  payload: Record<string, unknown>;
  status: BotJobStatus;
  attempts: number;
  max_attempts: number;
  last_error: string | null;
  discord_thread_id: string | null;
  discord_message_id: string | null;
  requested_by: string | null;
  locked_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface GuildRoleCacheRow {
  role_id: string;
  name: string;
  color: number;
  position: number;
  allowlisted: boolean;
  updated_at: string;
}

export interface StaffNoteRow {
  id: string;
  application_id: string;
  author_id: string;
  author_username: string;
  body: string;
  created_at: string;
}

export type AnnouncementKind = "NOTICE" | "PROMOTION" | "RULE_UPDATE" | "OPS";

export interface AnnouncementRow {
  id: string;
  title: string;
  body: string;
  kind: AnnouncementKind;
  pinned: boolean;
  created_by: string;
  created_by_username: string;
  discord_posted: boolean;
  created_at: string;
}
