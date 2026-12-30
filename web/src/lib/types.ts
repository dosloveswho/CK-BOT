export type ApplicationStatus =
  | "PENDING"
  | "APPROVED"
  | "REJECTED"
  | "DECLINED"
  | "CK"
  | "ORPHANED";

export type ApplicationStatusFilter = "ALL" | ApplicationStatus;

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

export type RoleRequestStatus = "PENDING" | "APPROVED" | "REJECTED";
export type RoleRequestStatusFilter = "ALL" | RoleRequestStatus;

export type BotJobStatus = "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED";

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
  interview_thread_id: string | null;
  submitted_at: string | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

/** Sanitized application view returned to applicants (excludes staff-only metadata). */
export interface ApplicantApplicationView {
  id: string;
  user_id: string;
  username: string;
  character_name: string | null;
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
  ck_reason: string | null;
  submitted_at: string | null;
  reviewed_at: string | null;
  ck_at: string | null;
  created_at: string;
  updated_at: string;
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
  application_reason?: string | null;
  recruiter?: string | null;
  server_experience?: string | null;
  character_suitability?: string | null;
  expires_at: string;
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

/** Public session representation returned to clients. NEVER contains accessToken. */
export interface SessionUser {
  userId: string;
  username: string;
  globalName: string | null;
  avatar: string | null;
  avatarUrl: string;
  isGuildMember: boolean;
  isStaff: boolean;
  hasFactionRole: boolean;
  rolesCheckedAt: number;
  expiresAt: number;
}

export interface AuthMeResponse {
  user: SessionUser | null;
  agreementVersion: string;
  factionName: string;
}

export interface ApplicationMeResponse {
  activeApplication: ApplicantApplicationView | null;
  pastApplications: ApplicantApplicationView[];
  draft: ApplicationDraftRow | null;
  agreementVersion: string;
  isGuildMember: boolean;
  hasFactionRole?: boolean;
  recruitmentOpen?: boolean;
  recruitmentClosedMessage?: string | null;
  blockedReason?: string | null;
  cooldownUntil?: string | null;
}

export interface ApplicationDraftResponse {
  draft: ApplicationDraftRow | null;
}

export interface SubmitApplicationInput {
  characterName: string;
  characterAge: number;
  oocAge: number;
  factionExperience: string;
  applicationReason: string;
  recruiter: string;
  serverExperience: string;
  characterSuitability: string;
  signature: string;
  agreementAccepted: true;
}

export interface DraftApplicationInput {
  characterName?: string | null;
  characterAge?: number | string | null;
  oocAge?: number | string | null;
  factionExperience?: string | null;
  applicationReason?: string | null;
  recruiter?: string | null;
  serverExperience?: string | null;
  characterSuitability?: string | null;
}

export interface SubmitApplicationResponse {
  application: ApplicantApplicationView;
}

export interface StaffApplicationListItem extends ApplicationRow {
  latestJob: BotJobRow | null;
}

export type StaffApplicationStatusCounts = Record<ApplicationStatusFilter, number>;

export interface StaffApplicationsListResponse {
  items: StaffApplicationListItem[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  hasMore: boolean;
  counts: StaffApplicationStatusCounts;
}

export interface StaffApplicationDetailResponse {
  application: ApplicationRow;
  staffActions: StaffActionRow[];
  agreementAcceptances: AgreementAcceptanceRow[];
  botJobs: BotJobRow[];
  staffNotes: StaffNoteRow[];
  allowlistedRoles: GuildRoleCacheRow[];
  applicantHistoryCount: number;
  otherApplications: ApplicationRow[];
}

export interface StaffMutationResponse {
  ok: true;
  jobId: string | null;
}

export interface StaffNoteResponse {
  note: StaffNoteRow;
}

export interface RetryJobResponse {
  ok: true;
  retried: true;
}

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

export interface RolesMeResponse {
  isGuildMember: boolean;
  currentRoles: GuildRoleCacheRow[];
  allowlistedRoles: GuildRoleCacheRow[];
  activeRequest: RoleRequestRow | null;
  pastRequests: RoleRequestRow[];
  approvedDossier?: {
    applicationId: string;
    characterName: string | null;
    approvedAt: string | null;
    agreementVersion: string | null;
    agreementTimestamp: string | null;
  } | null;
  rankHistory?: StaffActionRow[];
}

export interface DivisionConfig {
  id: string;
  name: string;
  color: string;
  discordRoleId?: string | null;
  mirrorDiscordRoleId?: string | null;
}

export type MemberRecordType = "STRIKE" | "WARNING" | "COMMENDATION";

export interface MemberRecordRow {
  id: string;
  user_id: string;
  username: string;
  record_type: MemberRecordType;
  reason: string;
  expires_at: string | null;
  issued_by: string;
  issued_by_username: string;
  created_at: string;
}

export interface GuildMemberCacheRow {
  user_id: string;
  username: string;
  global_name: string | null;
  nickname: string | null;
  avatar: string | null;
  highest_role_id: string | null;
  highest_role_name: string | null;
  role_ids: string[];
  division?: string | null;
  joined_at: string | null;
  updated_at: string;
}

export interface RosterMemberItem extends GuildMemberCacheRow {
  avatarUrl: string;
  applicationId: string | null;
  characterName: string | null;
  latestJob: BotJobRow | null;
  strikeCount?: number;
  warningCount?: number;
  commendationCount?: number;
  loa?: { start_date: string; end_date: string } | null;
}

export interface PortalSettingsRow {
  id: number;
  recruitment_open: boolean;
  recruitment_closed_message: string;
  reject_cooldown_days: number;
  ck_cooldown_days: number;
  public_roster_enabled: boolean;
  banner_url: string | null;
  tagline: string | null;
  faq_text: string | null;
  rules_version: string;
  rules_body: string;
  divisions_json?: DivisionConfig[];
  announcement_channel_id: string | null;
  updated_by: string | null;
  updated_by_username: string | null;
  updated_at: string;
}

export interface BlacklistRow {
  id: string;
  user_id: string | null;
  character_name: string | null;
  reason: string;
  expires_at: string | null;
  added_by: string;
  added_by_username: string;
  created_at: string;
}

export interface StaffMetricsResponse {
  pendingApplications: number;
  pendingRoleRequests: number;
  approvedCount: number;
  rejectedCount: number;
  ckCount: number;
  promotionsCount: number;
  avgReviewHours: number | null;
  membersByRole: Array<{ roleId: string; name: string; color: number; count: number }>;
  topReviewers: Array<{ staffId: string; username: string; count: number }>;
}

export interface RulesMeResponse {
  rulesVersion: string;
  rulesBody: string;
  updatedAt: string | null;
  acknowledged: boolean;
  acknowledgedAt: string | null;
  acknowledgedCount: number;
}

export interface StaffRoleRequestListItem extends RoleRequestRow {
  latestJob: BotJobRow | null;
}

export type StaffRoleRequestCounts = Record<RoleRequestStatusFilter, number>;

export interface StaffRoleRequestsListResponse {
  items: StaffRoleRequestListItem[];
  counts: StaffRoleRequestCounts;
  allowlistedRoles: GuildRoleCacheRow[];
  total?: number;
  page?: number;
  totalPages?: number;
}

export interface ApiErrorResponse {
  error: string;
  code?: string;
  details?: unknown;
}

export interface AuditLogRow {
  id: string;
  actor_id: string;
  actor_username: string;
  action: string;
  target_user_id: string | null;
  target_label: string | null;
  details: Record<string, unknown>;
  created_at: string;
}

export interface AuditLogsListResponse {
  items: AuditLogRow[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  actions: string[];
}

export type LoaStatus = "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED";
export type LoaStatusFilter = "ALL" | LoaStatus;

export interface LoaRequestRow {
  id: string;
  user_id: string;
  username: string;
  start_date: string;
  end_date: string;
  reason: string;
  status: LoaStatus;
  reviewed_by: string | null;
  reviewed_by_username: string | null;
  review_note: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface LoaMeResponse {
  isGuildMember: boolean;
  active: LoaRequestRow | null;
  past: LoaRequestRow[];
}

export interface StaffLoaListResponse {
  items: LoaRequestRow[];
  counts: Record<LoaStatusFilter, number>;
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

export type AnnouncementPublicRow = Omit<AnnouncementRow, "created_by" | "created_by_username">;

export interface AnnouncementsListResponse {
  items: AnnouncementRow[];
}

export interface PublicAnnouncementsListResponse {
  items: AnnouncementPublicRow[];
}

export interface RulesCompliancePendingMember {
  user_id: string;
  username: string;
  displayName: string;
  avatarUrl: string;
  highest_role_name: string | null;
  last_reminded_at: string | null;
}

export interface RulesComplianceResponse {
  rulesVersion: string;
  totalMembers: number;
  acknowledgedCount: number;
  pending: RulesCompliancePendingMember[];
}

export interface RulesRemindResponse {
  ok: true;
  queued: number;
  skippedRecent: number;
}
