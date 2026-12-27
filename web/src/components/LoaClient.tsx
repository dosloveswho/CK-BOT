"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, CalendarOff, Loader2, RefreshCw } from "lucide-react";
import type {
  ApiErrorResponse,
  LoaMeResponse,
  LoaStatus,
  SessionUser,
} from "@/lib/types";
import { DiscordMark } from "./DiscordMark";
import { InlineAlert } from "./InlineAlert";
import { SkeletonList } from "./SkeletonList";
import { TimestampText } from "./TimestampText";
import { useToast } from "./ToastProvider";

const STATUS_BADGE: Record<LoaStatus, { label: string; className: string }> = {
  PENDING: {
    label: "Pending Review",
    className: "border-[#d99a2b]/35 bg-[#d99a2b]/10 text-[#e7b455]",
  },
  APPROVED: {
    label: "Approved",
    className: "border-[#34a874]/35 bg-[#34a874]/10 text-[#7fd1aa]",
  },
  REJECTED: {
    label: "Rejected",
    className: "border-[#b43b40]/50 bg-[#b43b40]/15 text-[#f0a5a8]",
  },
  CANCELLED: {
    label: "Cancelled",
    className: "border-[#788296]/35 bg-[#788296]/10 text-[#9aa3b2]",
  },
};

function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function durationDays(startDate: string, endDate: string): number | null {
  if (!startDate || !endDate) return null;
  const start = Date.parse(`${startDate}T00:00:00Z`);
  const end = Date.parse(`${endDate}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return null;
  return Math.floor((end - start) / 86_400_000) + 1;
}

export function LoaClient({
  initialUser,
  factionName,
}: {
  initialUser: SessionUser | null;
  factionName: string;
}) {
  const { showToast } = useToast();
  const [user, setUser] = useState<SessionUser | null>(initialUser);
  const [data, setData] = useState<LoaMeResponse | null>(null);
  const [loading, setLoading] = useState(Boolean(initialUser));
  const [error, setError] = useState<string | null>(null);

  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  const minDate = useMemo(() => todayIsoDate(), []);

  const loadLoa = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/loa", { cache: "no-store", credentials: "same-origin" });
      if (res.status === 401) {
        setUser(null);
        return;
      }
      if (!res.ok) {
        const p = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        setError(p?.error || "Failed to load leave of absence requests.");
        return;
      }
      setData((await res.json()) as LoaMeResponse);
    } catch {
      setError("Network error while loading LOA status.");
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (user) void loadLoa();
  }, [user, loadLoa]);

  const spanDays = durationDays(startDate, endDate);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedReason = reason.trim();
    if (!startDate || !endDate) {
      setError("Please select both a start date and an end date.");
      return;
    }
    if (endDate < startDate) {
      setError("End date must be on or after the start date.");
      return;
    }
    if (spanDays !== null && spanDays > 90) {
      setError("Leave of absence requests cannot exceed 90 days.");
      return;
    }
    if (cleanedReason.length < 1 || cleanedReason.length > 500) {
      setError("Reason must be between 1 and 500 characters.");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/loa", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          startDate,
          endDate,
          reason: cleanedReason,
        }),
      });
      if (res.status === 401) {
        setUser(null);
        return;
      }
      if (!res.ok) {
        const p = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        const msg = p?.error || "Could not submit LOA request.";
        setError(msg);
        showToast(msg, "error");
        if (res.status === 409) await loadLoa();
        return;
      }
      setStartDate("");
      setEndDate("");
      setReason("");
      showToast("LOA request submitted for staff review.", "success");
      await loadLoa();
    } catch {
      const msg = "Network error while submitting LOA request.";
      setError(msg);
      showToast(msg, "error");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async (id: string) => {
    setCancelling(true);
    setError(null);
    try {
      const res = await fetch(`/api/loa/${encodeURIComponent(id)}/cancel`, {
        method: "POST",
        credentials: "same-origin",
      });
      if (res.status === 401) {
        setUser(null);
        return;
      }
      if (!res.ok) {
        const p = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        const msg = p?.error || "Failed to cancel LOA request.";
        setError(msg);
        showToast(msg, "error");
        return;
      }
      setConfirmCancel(false);
      showToast("LOA request cancelled.", "success");
      await loadLoa();
    } catch {
      const msg = "Network error while cancelling LOA request.";
      setError(msg);
      showToast(msg, "error");
    } finally {
      setCancelling(false);
    }
  };

  if (!user) {
    return (
      <section className="dossier-card mx-auto max-w-lg p-8 text-center sm:p-10">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-[#232732] bg-[#171a21] text-[#d99a2b]">
          <CalendarOff className="h-5 w-5" aria-hidden="true" />
        </div>
        <h1 className="mt-5 text-xl font-semibold text-[#f3f4f6]">Sign in for Leave of Absence</h1>
        <p className="mt-2 text-sm leading-relaxed text-[#9aa3b2]">
          Authenticate with Discord to submit or manage a leave of absence from {factionName}.
        </p>
        <div className="mt-6">
          <a
            href="/api/auth/login?next=/loa"
            className="dossier-btn-primary min-h-[44px] w-full px-5 text-sm sm:w-auto"
          >
            <DiscordMark className="h-4 w-4" />
            <span>Sign in with Discord</span>
          </a>
        </div>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[#858e9e]">
            {factionName} · Member Portal
          </p>
          <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-[#f3f4f6] sm:text-3xl">
            Leave of Absence
          </h1>
        </div>
        <button
          type="button"
          onClick={() => void loadLoa()}
          disabled={loading}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[#232732] bg-[#111318] px-3.5 text-xs font-medium text-[#9aa3b2] hover:border-[#343b4a] hover:text-[#f3f4f6] disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
          <span>Refresh</span>
        </button>
      </header>

      {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}

      {loading && !data ? (
        <SkeletonList rows={3} />
      ) : data && !data.isGuildMember ? (
        <section className="dossier-card p-8 text-center">
          <AlertTriangle className="mx-auto h-8 w-8 text-[#d99a2b]" aria-hidden="true" />
          <h2 className="mt-3 text-lg font-semibold text-[#f3f4f6]">Join the Discord Server First</h2>
          <p className="mt-2 text-sm text-[#9aa3b2]">
            We could not verify your membership in the {factionName} Discord server.
          </p>
        </section>
      ) : data?.active ? (
        <section className="dossier-card space-y-4 p-6">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#232732] pb-4">
            <div>
              <span
                className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-medium ${STATUS_BADGE[data.active.status].className}`}
              >
                {STATUS_BADGE[data.active.status].label}
              </span>
              <h2 className="mt-2.5 font-mono text-lg font-semibold text-[#f3f4f6]">
                {data.active.start_date} → {data.active.end_date}
              </h2>
              {durationDays(data.active.start_date, data.active.end_date) !== null ? (
                <p className="mt-0.5 font-mono text-xs text-[#858e9e]">
                  {durationDays(data.active.start_date, data.active.end_date)} day(s) total
                </p>
              ) : null}
            </div>
            <TimestampText
              iso={data.active.created_at}
              mode="relative"
              className="font-mono text-[11px] text-[#858e9e]"
            />
          </div>

          <p className="whitespace-pre-wrap break-words rounded-lg border border-[#232732] bg-[#171a21]/70 px-4 py-3 text-sm leading-relaxed text-[#c9d1df]">
            {data.active.reason}
          </p>

          {data.active.review_note ? (
            <p className="text-xs text-[#9aa3b2]">
              <span className="font-medium text-[#f3f4f6]">Staff Note: </span>
              {data.active.review_note}
            </p>
          ) : null}

          <div className="border-t border-[#232732] pt-4">
            {confirmCancel ? (
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="text-xs text-[#e7b455]">Cancel this LOA request?</span>
                <button
                  type="button"
                  disabled={cancelling}
                  onClick={() => setConfirmCancel(false)}
                  className="inline-flex min-h-[40px] items-center rounded-lg border border-[#232732] bg-[#171a21] px-3.5 text-xs font-medium text-[#9aa3b2] hover:text-[#f3f4f6] sm:min-h-[36px]"
                >
                  Keep LOA
                </button>
                <button
                  type="button"
                  disabled={cancelling}
                  onClick={() => void handleCancel(data.active!.id)}
                  className="dossier-btn-danger min-h-[40px] px-4 text-xs sm:min-h-[36px]"
                >
                  {cancelling ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : null}
                  <span>Confirm Cancel</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmCancel(true)}
                className="inline-flex min-h-[44px] items-center rounded-lg border border-[#b43b40]/55 bg-[#b43b40]/15 px-4 text-xs font-semibold text-[#f3c4c6] transition-colors hover:bg-[#b43b40]/25 sm:min-h-[38px]"
              >
                Cancel Request
              </button>
            )}
          </div>
        </section>
      ) : (
        <form onSubmit={handleSubmit} className="dossier-card space-y-5 p-6">
          <div className="border-b border-[#232732] pb-3.5">
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#858e9e]">
              New Request
            </p>
            <h2 className="mt-1 text-base font-semibold text-[#f3f4f6]">
              Request Leave of Absence
            </h2>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="loa-start" className="mb-1.5 block text-xs font-medium text-[#f3f4f6]">
                Start Date
              </label>
              <input
                id="loa-start"
                type="date"
                min={minDate}
                required
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="dossier-input min-h-[44px] font-mono sm:min-h-0"
              />
            </div>

            <div>
              <label htmlFor="loa-end" className="mb-1.5 block text-xs font-medium text-[#f3f4f6]">
                End Date
              </label>
              <input
                id="loa-end"
                type="date"
                min={startDate || minDate}
                required
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="dossier-input min-h-[44px] font-mono sm:min-h-0"
              />
            </div>
          </div>

          {spanDays !== null ? (
            <p className={`font-mono text-xs ${spanDays > 90 ? "text-[#e6787d]" : "text-[#858e9e]"}`}>
              Duration: {spanDays} day{spanDays === 1 ? "" : "s"}
              {spanDays > 90 ? " (max 90 days)" : ""}
            </p>
          ) : null}

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label htmlFor="loa-reason" className="text-xs font-medium text-[#f3f4f6]">
                Reason
              </label>
              <span className="font-mono text-[11px] text-[#858e9e]">{reason.trim().length} / 500</span>
            </div>
            <textarea
              id="loa-reason"
              rows={4}
              maxLength={500}
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Briefly let staff know why you will be away…"
              className="dossier-input resize-y"
            />
          </div>

          <button
            type="submit"
            disabled={submitting || !startDate || !endDate || !reason.trim()}
            className="dossier-btn-primary min-h-[44px] w-full px-5 text-sm sm:w-auto sm:text-xs"
          >
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            <span>Submit LOA Request</span>
          </button>
        </form>
      )}

      {data && data.past.length > 0 ? (
        <section className="dossier-card p-6">
          <h2 className="mb-4 border-b border-[#232732] pb-3 text-base font-semibold text-[#f3f4f6]">
            Past LOA Requests
          </h2>
          <div className="space-y-2.5">
            {data.past.map((req) => (
              <article
                key={req.id}
                className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-[#232732] bg-[#171a21]/60 px-4 py-3"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-medium text-[#f3f4f6]">
                      {req.start_date} → {req.end_date}
                    </span>
                    <span
                      className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium ${STATUS_BADGE[req.status].className}`}
                    >
                      {STATUS_BADGE[req.status].label}
                    </span>
                  </div>
                  <p className="whitespace-pre-wrap break-words text-xs text-[#9aa3b2]">
                    {req.reason}
                  </p>
                  {req.review_note ? (
                    <p className="text-xs text-[#c9d1df]">
                      <span className="font-medium text-[#f3f4f6]">Staff Note: </span>
                      {req.review_note}
                    </p>
                  ) : null}
                </div>
                <TimestampText
                  iso={req.reviewed_at || req.created_at}
                  mode="datetime"
                  className="shrink-0 font-mono text-[11px] text-[#858e9e]"
                />
              </article>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
