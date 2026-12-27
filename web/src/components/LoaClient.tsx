"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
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

const STATUS_STYLE: Record<LoaStatus, { label: string; className: string }> = {
  PENDING: {
    label: "Pending",
    className: "border border-[#c4a35a]/50 text-[#d1b470]",
  },
  APPROVED: {
    label: "Approved",
    className: "text-[#a8b482]",
  },
  REJECTED: {
    label: "Rejected",
    className: "border border-[#9e3535]/60 text-[#d46a6a]",
  },
  CANCELLED: {
    label: "Cancelled",
    className: "text-[#8f8a7f]",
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
      showToast("LOA request submitted.", "success");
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
      <section className="mx-auto max-w-md border-t border-b border-[#2c2b28] py-12 text-center">
        <h1 className="font-display text-3xl font-bold tracking-tight text-[#ece8df]">
          Sign in for Leave of Absence
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-[#b4afa3]">
          Sign in with Discord to request or manage a leave of absence from {factionName}.
        </p>
        <div className="mt-7">
          <a
            href="/api/auth/login?next=/loa"
            className="dossier-btn-primary inline-flex min-h-[44px] w-full items-center justify-center gap-2.5 px-6 py-2.5 text-sm font-semibold sm:w-auto"
          >
            <DiscordMark className="h-4 w-4" />
            <span>Sign in with Discord</span>
          </a>
        </div>
      </section>
    );
  }

  return (
    <div className="space-y-8">
      <header className="flex flex-col gap-3 border-b border-[#2c2b28] pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-[#ece8df] sm:text-4xl">
            Leave of Absence
          </h1>
          <p className="mt-1 text-sm text-[#b4afa3]">
            Let staff know when you&apos;ll be away (up to 90 days).
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadLoa()}
          disabled={loading}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[2px] border border-[#2c2b28] bg-[#181816] px-3.5 text-xs font-medium text-[#b4afa3] hover:border-[#45433e] hover:text-[#ece8df] disabled:opacity-50 sm:min-h-[36px]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
          <span>Refresh</span>
        </button>
      </header>

      {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}

      {loading && !data ? (
        <SkeletonList rows={3} />
      ) : data && !data.isGuildMember ? (
        <section className="border-l-2 border-[#c4a35a] pl-5 py-1">
          <h2 className="font-display text-2xl font-bold text-[#ece8df]">
            Join the Discord server first
          </h2>
          <p className="mt-2 text-sm text-[#b4afa3]">
            We could not verify your membership in the {factionName} Discord server.
          </p>
        </section>
      ) : data?.active ? (
        <section className="space-y-5 border-l-2 border-[#c4a35a] pl-5 py-1">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <span
                className={`inline-block rounded-[2px] px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide ${STATUS_STYLE[data.active.status].className}`}
              >
                {STATUS_STYLE[data.active.status].label}
              </span>
              <h2 className="mt-2 font-mono text-lg font-medium text-[#ece8df]">
                {data.active.start_date} → {data.active.end_date}
              </h2>
              {durationDays(data.active.start_date, data.active.end_date) !== null ? (
                <p className="mt-0.5 font-mono text-xs text-[#8f8a7f]">
                  {durationDays(data.active.start_date, data.active.end_date)} day(s)
                </p>
              ) : null}
            </div>
            <TimestampText
              iso={data.active.created_at}
              mode="relative"
              className="font-mono text-[11px] text-[#8f8a7f]"
            />
          </div>

          <p className="max-w-2xl whitespace-pre-wrap break-words text-sm leading-relaxed text-[#ece8df]">
            {data.active.reason}
          </p>

          {data.active.review_note ? (
            <p className="text-xs text-[#b4afa3]">
              <span className="font-medium text-[#ece8df]">Staff note: </span>
              {data.active.review_note}
            </p>
          ) : null}

          <div className="border-t border-[#2c2b28] pt-4">
            {confirmCancel ? (
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-xs text-[#d1b470]">Cancel this LOA?</span>
                <button
                  type="button"
                  disabled={cancelling}
                  onClick={() => setConfirmCancel(false)}
                  className="inline-flex min-h-[40px] items-center rounded-[2px] border border-[#2c2b28] bg-[#181816] px-3.5 text-xs font-medium text-[#b4afa3] hover:text-[#ece8df] sm:min-h-[36px]"
                >
                  Keep LOA
                </button>
                <button
                  type="button"
                  disabled={cancelling}
                  onClick={() => void handleCancel(data.active!.id)}
                  className="dossier-btn-danger inline-flex min-h-[40px] items-center gap-1.5 px-4 text-xs sm:min-h-[36px]"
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
                className="dossier-btn-danger inline-flex min-h-[44px] items-center px-4 text-xs font-semibold sm:min-h-[38px]"
              >
                Cancel Request
              </button>
            )}
          </div>
        </section>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-6">
          <h2 className="font-display text-2xl font-bold text-[#ece8df]">New Request</h2>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="loa-start" className="mb-1.5 block text-xs font-medium text-[#ece8df]">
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
              <label htmlFor="loa-end" className="mb-1.5 block text-xs font-medium text-[#ece8df]">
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
            <p className={`font-mono text-xs ${spanDays > 90 ? "text-[#d46a6a]" : "text-[#8f8a7f]"}`}>
              Duration: {spanDays} day{spanDays === 1 ? "" : "s"}
              {spanDays > 90 ? " (max 90)" : ""}
            </p>
          ) : null}

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label htmlFor="loa-reason" className="text-xs font-medium text-[#ece8df]">
                Reason
              </label>
              <span className="font-mono text-[11px] text-[#8f8a7f] tabular-nums">
                {reason.trim().length}/500
              </span>
            </div>
            <textarea
              id="loa-reason"
              rows={4}
              maxLength={500}
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Briefly let staff know why you will be away."
              className="dossier-input resize-y"
            />
          </div>

          <button
            type="submit"
            disabled={submitting || !startDate || !endDate || !reason.trim()}
            className="dossier-btn-primary inline-flex min-h-[44px] w-full items-center justify-center gap-2 px-6 py-2.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-45 sm:w-auto"
          >
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            <span>Submit Request</span>
          </button>
        </form>
      )}

      {data && data.past.length > 0 ? (
        <section className="border-t border-[#2c2b28] pt-6">
          <h2 className="font-display text-2xl font-bold text-[#ece8df]">Past Requests</h2>
          <div className="mt-3 divide-y divide-[#2c2b28] border-t border-b border-[#2c2b28]">
            {data.past.map((req) => (
              <article
                key={req.id}
                className="flex flex-wrap items-start justify-between gap-3 py-3.5"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="font-mono text-xs font-medium text-[#ece8df]">
                      {req.start_date} → {req.end_date}
                    </span>
                    <span
                      className={`inline-block rounded-[2px] px-1.5 py-0.5 text-[11px] font-medium uppercase tracking-wide ${STATUS_STYLE[req.status].className}`}
                    >
                      {STATUS_STYLE[req.status].label}
                    </span>
                  </div>
                  <p className="whitespace-pre-wrap break-words text-xs text-[#b4afa3]">
                    {req.reason}
                  </p>
                  {req.review_note ? (
                    <p className="text-xs text-[#b4afa3]">
                      <span className="font-medium text-[#ece8df]">Staff note: </span>
                      {req.review_note}
                    </p>
                  ) : null}
                </div>
                <TimestampText
                  iso={req.reviewed_at || req.created_at}
                  mode="datetime"
                  className="shrink-0 font-mono text-[11px] text-[#8f8a7f]"
                />
              </article>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
