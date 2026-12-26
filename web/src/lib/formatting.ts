import type { ApplicationStatus, BotJobStatus, BotJobType, StaffActionType } from "./types";

export function formatAgreementVersion(version?: string | null): string {
  if (!version) return "unknown";
  const cleaned = version.trim();
  if (!cleaned) return "unknown";
  const normalized = cleaned.replace(/^v+/i, "");
  return normalized.length > 0 ? `v${normalized}` : "unknown";
}

export function formatStatusLabel(status: ApplicationStatus): string {
  switch (status) {
    case "PENDING":
      return "Pending";
    case "APPROVED":
      return "Approved";
    case "REJECTED":
      return "Rejected";
    case "DECLINED":
      return "Declined";
    case "CK":
      return "CK";
    case "ORPHANED":
      return "Orphaned";
    default:
      return String(status);
  }
}

export function formatJobTypeLabel(jobType: BotJobType): string {
  switch (jobType) {
    case "NOTIFY_SUBMITTED":
      return "Review Alert";
    case "APPROVE_SYNC":
      return "Approval Sync";
    case "REJECT_SYNC":
      return "Rejection Sync";
    case "CK_SYNC":
      return "CK Sync";
    case "OPEN_INTERVIEW":
      return "Interview Thread";
    case "ROLE_REQUEST_NOTIFY":
      return "Role Request Alert";
    case "ROLE_CHANGE_SYNC":
      return "Role Sync";
    case "DIRECT_ROLE_SYNC":
      return "Direct Rank Sync";
    case "DIRECT_CK_SYNC":
      return "Direct CK Sync";
    case "FORCE_ROSTER_SYNC":
      return "Roster Sync";
    case "DISCIPLINE_DM":
      return "Discipline DM";
    case "DIVISION_ROLE_SYNC":
      return "Division Sync";
    default:
      return String(jobType);
  }
}

export function formatJobStatusLabel(status: BotJobStatus): string {
  switch (status) {
    case "PENDING":
      return "Queued";
    case "PROCESSING":
      return "Syncing";
    case "COMPLETED":
      return "Synced";
    case "FAILED":
      return "Failed";
    default:
      return String(status);
  }
}

export function formatStaffActionLabel(action: StaffActionType): string {
  switch (action) {
    case "APPROVED":
      return "Approved";
    case "REJECTED":
      return "Rejected";
    case "CK":
      return "Character Killed (CK)";
    case "CLOSED":
      return "Ticket Closed";
    case "REOPENED":
      return "Reopened";
    case "RECREATED":
      return "Ticket Recreated";
    case "ORPHANED":
      return "Marked Orphaned";
    case "AGREEMENT_ACCEPTED":
      return "CK Agreement Accepted";
    case "AGREEMENT_DECLINED":
      return "CK Agreement Declined";
    case "CLOSE_CANCELLED":
      return "Close Cancelled";
    case "ANONYMIZED":
      return "Data Anonymized";
    case "PROMOTED":
      return "Promoted / Role Changed";
    case "ROLE_REQUEST_APPROVED":
      return "Role Request Approved";
    case "ROLE_REQUEST_REJECTED":
      return "Role Request Rejected";
    default:
      return String(action);
  }
}

export function formatDateTime(iso?: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function formatRelativeTime(iso?: string | null): string {
  if (!iso) return "—";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "—";
  const diffSec = Math.round((ms - Date.now()) / 1000);
  const abs = Math.abs(diffSec);

  const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  if (abs < 60) return rtf.format(diffSec, "second");
  if (abs < 3600) return rtf.format(Math.round(diffSec / 60), "minute");
  if (abs < 86_400) return rtf.format(Math.round(diffSec / 3600), "hour");
  if (abs < 2_592_000) return rtf.format(Math.round(diffSec / 86_400), "day");
  return formatDateTime(iso);
}

/**
 * Converts a 24-bit integer Discord role color into a CSS hex string.
 */
export function roleColorToHex(color: number | null | undefined): string {
  if (!color || !Number.isFinite(color) || color <= 0) return "#94a3b8";
  return `#${Math.min(0xffffff, Math.max(0, Math.floor(color))).toString(16).padStart(6, "0")}`;
}

/**
 * Sanitizes free-text search input before embedding into a PostgREST `.or()` `ilike` filter.
 * Strips filter-syntax metacharacters and LIKE wildcards to prevent filter injection.
 */
export function sanitizePostgrestSearchTerm(raw: string): string {
  return raw
    .replace(/[,()\\"'*:;%_]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 64);
}
