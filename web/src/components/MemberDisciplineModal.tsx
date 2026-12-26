"use client";

import { useCallback, useEffect, useId, useState } from "react";
import Image from "next/image";
import {
  AlertCircle,
  AlertTriangle,
  Award,
  CheckCircle2,
  Loader2,
  ShieldAlert,
  Trash2,
  X,
} from "lucide-react";
import { formatDateTime } from "@/lib/formatting";
import type {
  ApiErrorResponse,
  MemberRecordRow,
  MemberRecordType,
  RosterMemberItem,
} from "@/lib/types";

interface MemberDisciplineModalProps {
  member: RosterMemberItem | null;
  onClose: () => void;
  onChanged: () => Promise<void> | void;
}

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
        badgeClass: "border-[#d94f56]/40 bg-[#d94f56]/12 text-[#e6787d]",
        activeClass: "border-[#d94f56] bg-[#d94f56]/15 text-[#ef8e92]",
        icon: ShieldAlert,
      };
    case "COMMENDATION":
      return {
        label: "Commendation",
        badgeClass: "border-[#34a874]/40 bg-[#34a874]/12 text-[#7fd1aa]",
        activeClass: "border-[#34a874] bg-[#34a874]/15 text-[#7fd1aa]",
        icon: Award,
      };
    default:
      return {
        label: "Warning",
        badgeClass: "border-[#d99a2b]/40 bg-[#d99a2b]/12 text-[#ecc16b]",
        activeClass: "border-[#d99a2b] bg-[#d99a2b]/15 text-[#ecc16b]",
        icon: AlertTriangle,
      };
  }
}

export function MemberDisciplineModal({
  member,
  onClose,
  onChanged,
}: MemberDisciplineModalProps) {
  const [records, setRecords] = useState<MemberRecordRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [recordType, setRecordType] = useState<MemberRecordType>("WARNING");
  const [reason, setReason] = useState("");
  const [expiresDate, setExpiresDate] = useState("");
  const [sendDm, setSendDm] = useState(false);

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
    setError(null);
    setSuccess(null);
    void loadRecords(member.user_id);
  }, [member, loadRecords]);

  useEffect(() => {
    if (!member) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !submitting && !deletingId) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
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
    setSuccess(null);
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
        setError((payload as ApiErrorResponse | null)?.error || "Failed to issue record.");
        return;
      }
      setReason("");
      setExpiresDate("");
      setSendDm(false);
      setSuccess(
        sendDm
          ? `${recordTypeMeta(recordType).label} saved and Discord DM queued.`
          : `${recordTypeMeta(recordType).label} saved to staff dossier.`,
      );
      await loadRecords(member.user_id);
      await onChanged();
    } catch {
      setError("Network error while saving record.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (recordId: string) => {
    setDeletingId(recordId);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch(`/api/staff/discipline/${encodeURIComponent(recordId)}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (!res.ok) {
        const p = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        setError(p?.error || "Failed to delete record.");
        return;
      }
      setRecords((prev) => prev.filter((r) => r.id !== recordId));
      await onChanged();
    } catch {
      setError("Network error while deleting record.");
    } finally {
      setDeletingId(null);
    }
  };

  const nowMs = Date.now();

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#040507]/80 p-4 backdrop-blur-sm"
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
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-[#232732] bg-[#111318] shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-[#232732] px-5 py-4">
          <div className="flex items-center gap-3">
            <Image
              src={member.avatarUrl}
              alt={displayName}
              width={40}
              height={40}
              unoptimized
              className="h-10 w-10 rounded-full border border-[#232732] object-cover"
            />
            <div>
              <h2 id={titleId} className="text-base font-semibold text-[#f3f4f6]">
                Discipline &amp; Commendations
              </h2>
              <p id={descId} className="mt-0.5 font-mono text-[11px] text-[#697282]">
                {displayName} · @{member.username} · Staff Only
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting || deletingId !== null}
            aria-label="Close records modal"
            className="rounded-lg p-1.5 text-[#697282] transition-colors hover:bg-[#171a21] hover:text-[#f3f4f6] disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {success ? (
            <div className="flex items-start gap-2 rounded-lg border border-[#34a874]/35 bg-[#34a874]/10 px-3.5 py-2.5 text-xs text-[#7fd1aa]">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{success}</span>
            </div>
          ) : null}

          {error ? (
            <div className="flex items-start gap-2 rounded-lg border border-[#d94f56]/35 bg-[#d94f56]/10 px-3.5 py-2.5 text-xs text-[#e6787d]">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          ) : null}

          <form onSubmit={handleSubmit} className="space-y-3.5 rounded-lg border border-[#232732] bg-[#171a21]/60 p-4">
            <div className="flex flex-wrap gap-2">
              {(["WARNING", "STRIKE", "COMMENDATION"] as MemberRecordType[]).map((type) => {
                const meta = recordTypeMeta(type);
                const Icon = meta.icon;
                const active = recordType === type;
                return (
                  <button
                    key={type}
                    type="button"
                    onClick={() => setRecordType(type)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                      active
                        ? meta.activeClass
                        : "border-[#232732] bg-[#111318] text-[#9aa3b2] hover:border-[#343b4a] hover:text-[#f3f4f6]"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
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
                <span className="font-mono text-[11px] text-[#697282]">{reason.length} / 500</span>
              </div>
              <textarea
                id="discipline-reason"
                rows={3}
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Describe the incident, warning, or commendation…"
                className="dossier-input resize-y text-xs"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-4">
                <label className="flex items-center gap-2 text-xs text-[#9aa3b2]">
                  <span>Expires (optional)</span>
                  <input
                    type="date"
                    value={expiresDate}
                    onChange={(e) => setExpiresDate(e.target.value)}
                    className="dossier-input w-auto py-1 font-mono text-[11px]"
                  />
                </label>
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#9aa3b2]">
                  <input
                    type="checkbox"
                    checked={sendDm}
                    onChange={(e) => setSendDm(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[#d99a2b]"
                  />
                  <span>DM member &amp; log</span>
                </label>
              </div>

              <button
                type="submit"
                disabled={submitting || reason.trim().length === 0}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#d99a2b] bg-[#d99a2b] px-3.5 py-1.5 text-xs font-semibold text-[#0a0b0e] hover:bg-[#e5a83c] disabled:opacity-45"
              >
                {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                <span>Issue {recordTypeMeta(recordType).label}</span>
              </button>
            </div>
          </form>

          <div className="space-y-2.5">
            <h3 className="font-mono text-[11px] font-medium uppercase tracking-[0.12em] text-[#697282]">
              History ({records.length})
            </h3>
            {loading ? (
              <div className="flex items-center justify-center gap-2 py-8 text-xs text-[#9aa3b2]">
                <Loader2 className="h-4 w-4 animate-spin text-[#d99a2b]" />
                <span>Loading history…</span>
              </div>
            ) : records.length === 0 ? (
              <p className="rounded-lg border border-[#232732] bg-[#171a21]/40 py-6 text-center text-xs text-[#697282]">
                No strikes, warnings, or commendations recorded for this member.
              </p>
            ) : (
              <div className="space-y-2">
                {records.map((rec) => {
                  const meta = recordTypeMeta(rec.record_type);
                  const expired = rec.expires_at ? Date.parse(rec.expires_at) <= nowMs : false;
                  return (
                    <div
                      key={rec.id}
                      className={`rounded-lg border border-[#232732] bg-[#171a21]/50 p-3.5 ${
                        expired ? "opacity-60" : ""
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium ${meta.badgeClass}`}
                            >
                              {meta.label}
                            </span>
                            {expired ? (
                              <span className="rounded-full border border-[#343b4a] bg-[#111318] px-2 py-0.5 font-mono text-[10px] text-[#697282]">
                                Expired
                              </span>
                            ) : rec.expires_at ? (
                              <span className="font-mono text-[10px] text-[#697282]">
                                Expires {formatDateTime(rec.expires_at)}
                              </span>
                            ) : null}
                          </div>
                          <p className="whitespace-pre-wrap text-xs leading-relaxed text-[#f3f4f6]">
                            {rec.reason}
                          </p>
                          <p className="font-mono text-[10px] text-[#697282]">
                            Issued by @{rec.issued_by_username} · {formatDateTime(rec.created_at)}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleDelete(rec.id)}
                          disabled={deletingId !== null}
                          title="Delete record"
                          aria-label="Delete record"
                          className="rounded-lg p-1.5 text-[#697282] transition-colors hover:bg-[#d94f56]/15 hover:text-[#e6787d] disabled:opacity-45"
                        >
                          {deletingId === rec.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5" />
                          )}
                        </button>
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
