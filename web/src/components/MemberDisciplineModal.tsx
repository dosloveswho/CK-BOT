"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { AlertTriangle, Award, Loader2, ShieldAlert, Trash2, X } from "lucide-react";
import type {
  ApiErrorResponse,
  MemberRecordRow,
  MemberRecordType,
  RosterMemberItem,
} from "@/lib/types";
import { InlineAlert } from "./InlineAlert";
import { TimestampText } from "./TimestampText";
import { useToast } from "./ToastProvider";
import { UserAvatar } from "./UserAvatar";

interface MemberDisciplineModalProps {
  member: RosterMemberItem | null;
  onClose: () => void;
  onChanged: () => Promise<void> | void;
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

function recordTypeMeta(type: MemberRecordType): {
  label: string;
  badgeClass: string;
  activeClass: string;
  icon: typeof ShieldAlert;
} {
  switch (type) {
    case "STRIKE":
      return {
        label: "Strike",
        badgeClass: "border-[#b43b40]/50 bg-[#b43b40]/15 text-[#f0a5a8]",
        activeClass: "border-[#b43b40] bg-[#b43b40]/20 text-[#f7d9db]",
        icon: ShieldAlert,
      };
    case "COMMENDATION":
      return {
        label: "Commendation",
        badgeClass: "border-[#34a874]/40 bg-[#34a874]/12 text-[#7fd1aa]",
        activeClass: "border-[#34a874] bg-[#34a874]/15 text-[#a8e2c5]",
        icon: Award,
      };
    default:
      return {
        label: "Warning",
        badgeClass: "border-[#d99a2b]/40 bg-[#d99a2b]/12 text-[#ecc16b]",
        activeClass: "border-[#d99a2b] bg-[#d99a2b]/15 text-[#f1cf8a]",
        icon: AlertTriangle,
      };
  }
}

export function MemberDisciplineModal({
  member,
  onClose,
  onChanged,
}: MemberDisciplineModalProps) {
  const { showToast } = useToast();
  const [records, setRecords] = useState<MemberRecordRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [recordType, setRecordType] = useState<MemberRecordType>("WARNING");
  const [reason, setReason] = useState("");
  const [expiresDate, setExpiresDate] = useState("");
  const [sendDm, setSendDm] = useState(false);

  const dialogRef = useRef<HTMLDivElement>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const descId = useId();

  const loadRecords = useCallback(async (userId: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/staff/discipline?userId=${encodeURIComponent(userId)}`, {
        cache: "no-store",
        credentials: "same-origin",
      });
      if (!res.ok) {
        const p = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        setError(p?.error || "Failed to load member records.");
        return;
      }
      const json = (await res.json()) as { records: MemberRecordRow[] };
      setRecords(json.records);
    } catch {
      setError("Network error while loading records.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!member) return;
    setRecordType("WARNING");
    setReason("");
    setExpiresDate("");
    setSendDm(false);
    setConfirmDeleteId(null);
    setError(null);
    void loadRecords(member.user_id);
  }, [member, loadRecords]);

  useEffect(() => {
    if (!member) return;
    restoreFocusRef.current = document.activeElement as HTMLElement | null;
    const frame = requestAnimationFrame(() => {
      reasonRef.current?.focus();
    });
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !submitting && !deletingId) {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key === "Tab" && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        ).filter((el) => el.offsetParent !== null);
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (event.shiftKey) {
          if (document.activeElement === first || !dialogRef.current.contains(document.activeElement)) {
            event.preventDefault();
            last.focus();
          }
        } else if (document.activeElement === last || !dialogRef.current.contains(document.activeElement)) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      cancelAnimationFrame(frame);
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
      const prev = restoreFocusRef.current;
      if (prev && typeof prev.focus === "function") {
        prev.focus();
      }
    };
  }, [member, onClose, submitting, deletingId]);

  if (!member) return null;

  const displayName = member.characterName || member.global_name || member.username;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = reason.trim();
    if (cleaned.length < 1 || cleaned.length > 500) {
      setError("Reason must be between 1 and 500 characters.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const expiresAt = expiresDate ? `${expiresDate}T23:59:59.000Z` : null;
      const res = await fetch("/api/staff/discipline", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: member.user_id,
          recordType,
          reason: cleaned,
          expiresAt,
          sendDm,
        }),
      });
      const payload = (await res.json().catch(() => null)) as
        | { ok?: true; record?: MemberRecordRow; jobId?: string | null }
        | ApiErrorResponse
        | null;
      if (!res.ok) {
        const msg = (payload as ApiErrorResponse | null)?.error || "Failed to issue record.";
        setError(msg);
        showToast(msg, "error");
        return;
      }
      const label = recordTypeMeta(recordType).label;
      setReason("");
      setExpiresDate("");
      setSendDm(false);
      showToast(
        sendDm ? `${label} saved and Discord DM queued.` : `${label} saved to staff dossier.`,
        "success",
      );
      await loadRecords(member.user_id);
      await onChanged();
    } catch {
      const msg = "Network error while saving record.";
      setError(msg);
      showToast(msg, "error");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (recordId: string) => {
    setDeletingId(recordId);
    setError(null);
    try {
      const res = await fetch(`/api/staff/discipline/${encodeURIComponent(recordId)}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (!res.ok) {
        const p = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        const msg = p?.error || "Failed to delete record.";
        setError(msg);
        showToast(msg, "error");
        return;
      }
      setConfirmDeleteId(null);
      setRecords((prev) => prev.filter((r) => r.id !== recordId));
      showToast("Record deleted from staff dossier.", "success");
      await onChanged();
    } catch {
      const msg = "Network error while deleting record.";
      setError(msg);
      showToast(msg, "error");
    } finally {
      setDeletingId(null);
    }
  };

  const nowMs = Date.now();

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#040507]/80 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descId}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !submitting && !deletingId) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        className="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl border border-[#232732] bg-[#111318] pb-[env(safe-area-inset-bottom)] shadow-2xl sm:rounded-xl sm:pb-0"
      >
        <div className="flex items-start justify-between gap-4 border-b border-[#232732] px-5 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <UserAvatar src={member.avatarUrl} alt={displayName} size={40} />
            <div className="min-w-0">
              <h2 id={titleId} className="text-base font-semibold text-[#f3f4f6]">
                Discipline &amp; Commendations
              </h2>
              <p id={descId} className="mt-0.5 truncate font-mono text-[11px] text-[#858e9e]">
                {displayName} · @{member.username} · Staff Only
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting || deletingId !== null}
            aria-label="Close records modal"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-[#858e9e] transition-colors hover:bg-[#171a21] hover:text-[#f3f4f6] disabled:opacity-50 sm:h-8 sm:w-8"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}

          <form
            onSubmit={handleSubmit}
            className="space-y-3.5 rounded-lg border border-[#232732] bg-[#171a21]/60 p-4"
          >
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Record type">
              {(["WARNING", "STRIKE", "COMMENDATION"] as MemberRecordType[]).map((type) => {
                const meta = recordTypeMeta(type);
                const Icon = meta.icon;
                const active = recordType === type;
                return (
                  <button
                    key={type}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setRecordType(type)}
                    className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors sm:min-h-[34px] ${
                      active
                        ? meta.activeClass
                        : "border-[#232732] bg-[#111318] text-[#9aa3b2] hover:border-[#343b4a] hover:text-[#f3f4f6]"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{meta.label}</span>
                  </button>
                );
              })}
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <label htmlFor="discipline-reason" className="text-xs font-medium text-[#9aa3b2]">
                  Reason / Note
                </label>
                <span className="font-mono text-[11px] text-[#858e9e]">{reason.length} / 500</span>
              </div>
              <textarea
                ref={reasonRef}
                id="discipline-reason"
                rows={3}
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Describe the incident, warning, or commendation…"
                className="dossier-input resize-y"
              />
            </div>

            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-4">
                <label className="flex items-center gap-2 text-xs text-[#9aa3b2]">
                  <span>Expires</span>
                  <input
                    type="date"
                    value={expiresDate}
                    onChange={(e) => setExpiresDate(e.target.value)}
                    className="dossier-input w-auto py-1 font-mono text-xs"
                  />
                </label>
                <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-2 text-xs text-[#9aa3b2]">
                  <input
                    type="checkbox"
                    checked={sendDm}
                    onChange={(e) => setSendDm(e.target.checked)}
                    className="h-4 w-4 accent-[#d99a2b]"
                  />
                  <span>DM member &amp; log</span>
                </label>
              </div>

              <button
                type="submit"
                disabled={submitting || reason.trim().length === 0}
                className="dossier-btn-primary min-h-[44px] px-4 py-2 text-xs sm:min-h-[36px]"
              >
                {submitting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : null}
                <span>Issue {recordTypeMeta(recordType).label}</span>
              </button>
            </div>
          </form>

          <div className="space-y-2.5">
            <h3 className="font-mono text-[11px] font-medium uppercase tracking-[0.12em] text-[#858e9e]">
              History ({records.length})
            </h3>
            {loading ? (
              <div className="space-y-2" role="status" aria-busy="true">
                {[1, 2].map((n) => (
                  <div
                    key={n}
                    className="h-20 animate-pulse rounded-lg border border-[#232732]/60 bg-[#171a21]/60"
                  />
                ))}
              </div>
            ) : records.length === 0 ? (
              <p className="rounded-lg border border-[#232732] bg-[#171a21]/40 py-6 text-center text-xs text-[#858e9e]">
                No strikes, warnings, or commendations recorded for this member.
              </p>
            ) : (
              <div className="space-y-2">
                {records.map((rec) => {
                  const meta = recordTypeMeta(rec.record_type);
                  const expired = rec.expires_at ? Date.parse(rec.expires_at) <= nowMs : false;
                  const confirming = confirmDeleteId === rec.id;
                  return (
                    <div
                      key={rec.id}
                      className={`rounded-lg border border-[#232732] bg-[#171a21]/50 p-3.5 ${
                        expired ? "opacity-65" : ""
                      }`}
                    >
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium ${meta.badgeClass}`}
                            >
                              {meta.label}
                            </span>
                            {expired ? (
                              <span className="rounded-full border border-[#343b4a] bg-[#111318] px-2 py-0.5 font-mono text-[10px] text-[#858e9e]">
                                Expired
                              </span>
                            ) : rec.expires_at ? (
                              <span className="font-mono text-[10px] text-[#858e9e]">
                                Expires <TimestampText iso={rec.expires_at} mode="datetime" />
                              </span>
                            ) : null}
                          </div>
                          <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-[#f3f4f6]">
                            {rec.reason}
                          </p>
                          <p className="font-mono text-[10px] text-[#858e9e]">
                            Issued by @{rec.issued_by_username} ·{" "}
                            <TimestampText iso={rec.created_at} mode="datetime" />
                          </p>
                        </div>

                        {confirming ? (
                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              disabled={deletingId === rec.id}
                              className="inline-flex min-h-[34px] items-center rounded-md border border-[#232732] bg-[#111318] px-2.5 text-[11px] font-medium text-[#9aa3b2] hover:text-[#f3f4f6]"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDelete(rec.id)}
                              disabled={deletingId !== null}
                              className="dossier-btn-danger min-h-[34px] px-2.5 text-[11px]"
                            >
                              {deletingId === rec.id ? (
                                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                              ) : null}
                              <span>Confirm</span>
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(rec.id)}
                            disabled={deletingId !== null}
                            title="Delete record"
                            aria-label="Delete record"
                            className="inline-flex h-9 w-9 shrink-0 items-center justify-center self-start rounded-lg text-[#858e9e] transition-colors hover:bg-[#b43b40]/15 hover:text-[#e6787d] disabled:opacity-45 sm:h-8 sm:w-8"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
