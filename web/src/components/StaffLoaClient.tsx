"use client";

import { useCallback, useEffect, useState } from "react";
import { CalendarOff, CheckCircle2, Loader2, RefreshCw, XCircle } from "lucide-react";
import type {
  ApiErrorResponse,
  LoaRequestRow,
  LoaStatus,
  LoaStatusFilter,
  SessionUser,
  StaffLoaListResponse,
} from "@/lib/types";
import { ConfirmReasonModal } from "./ConfirmReasonModal";
import { CopyIdButton } from "./CopyIdButton";
import { InlineAlert } from "./InlineAlert";
import { SkeletonList } from "./SkeletonList";
import { StaffAuthGate } from "./StaffAuthGate";
import { StaffTabs } from "./StaffTabs";
import { TimestampText } from "./TimestampText";
import { useToast } from "./ToastProvider";

const FILTERS: readonly LoaStatusFilter[] = ["ALL", "PENDING", "APPROVED", "REJECTED", "CANCELLED"];

const STATUS_BADGE: Record<LoaStatus, { label: string; className: string }> = {
  PENDING: {
    label: "Pending",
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

function computeDurationDays(startDate: string, endDate: string): number {
  const start = Date.parse(`${startDate}T00:00:00Z`);
  const end = Date.parse(`${endDate}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return 1;
  return Math.floor((end - start) / 86_400_000) + 1;
}

export function StaffLoaClient({ initialUser }: { initialUser: SessionUser | null }) {
  const { showToast } = useToast();
  const [user, setUser] = useState<SessionUser | null>(initialUser);
  const [status, setStatus] = useState<LoaStatusFilter>("PENDING");
  const [data, setData] = useState<StaffLoaListResponse | null>(null);
  const [loading, setLoading] = useState(Boolean(initialUser));
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState<string | null>(null);

  const [busyById, setBusyById] = useState<Record<string, boolean>>({});
  const [rejectTarget, setRejectTarget] = useState<LoaRequestRow | null>(null);
  const [rejectError, setRejectError] = useState<string | null>(null);

  const loadList = useCallback(
    async (silent = false) => {
      if (!user) return;
      if (silent) setRefreshing(true);
      else setLoading(true);
      setError(null);
      setForbidden(null);

      try {
        const res = await fetch(`/api/staff/loa?status=${status}`, {
          cache: "no-store",
          credentials: "same-origin",
        });
        if (res.status === 401) {
          setUser(null);
          return;
        }
        if (res.status === 403) {
          const p = (await res.json().catch(() => null)) as ApiErrorResponse | null;
          setForbidden(p?.error || "Staff role required.");
          return;
        }
        if (!res.ok) {
          const p = (await res.json().catch(() => null)) as ApiErrorResponse | null;
          const msg = p?.error || "Failed to load LOA requests.";
          setError(msg);
          if (silent) showToast(msg, "error");
          return;
        }
        setData((await res.json()) as StaffLoaListResponse);
      } catch {
        const msg = "Network error while loading LOA requests.";
        setError(msg);
        if (silent) showToast(msg, "error");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [user, status, showToast],
  );

  useEffect(() => {
    if (user) void loadList(Boolean(data));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, status]);

  const handleApprove = async (item: LoaRequestRow) => {
    setBusyById((prev) => ({ ...prev, [item.id]: true }));
    try {
      const res = await fetch(`/api/staff/loa/${encodeURIComponent(item.id)}/approve`, {
        method: "POST",
        credentials: "same-origin",
      });
      if (res.status === 401) {
        setUser(null);
        return;
      }
      if (!res.ok) {
        const p = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        showToast(p?.error || "Failed to approve LOA request.", "error");
        return;
      }
      showToast(`Approved LOA for @${item.username}. Notification queued.`, "success");
      await loadList(true);
    } catch {
      showToast("Network error while approving LOA request.", "error");
    } finally {
      setBusyById((prev) => ({ ...prev, [item.id]: false }));
    }
  };

  const handleConfirmReject = async (note: string) => {
    if (!rejectTarget) return;
    const target = rejectTarget;
    setBusyById((prev) => ({ ...prev, [target.id]: true }));
    setRejectError(null);
    try {
      const res = await fetch(`/api/staff/loa/${encodeURIComponent(target.id)}/reject`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(note ? { note } : {}),
      });
      if (res.status === 401) {
        setRejectTarget(null);
        setUser(null);
        return;
      }
      if (!res.ok) {
        const p = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        setRejectError(p?.error || "Failed to reject LOA request.");
        return;
      }
      setRejectTarget(null);
      showToast(`Rejected LOA for @${target.username}. Notification queued.`, "success");
      await loadList(true);
    } catch {
      setRejectError("Network error while rejecting LOA request.");
    } finally {
      setBusyById((prev) => ({ ...prev, [target.id]: false }));
    }
  };

  if (!user) {
    return <StaffAuthGate mode="signin" nextPath="/staff/loa" />;
  }
  if (forbidden) {
    return <StaffAuthGate mode="forbidden" nextPath="/staff/loa" message={forbidden} />;
  }

  const items = data?.items ?? [];

  return (
    <div className="space-y-6">
      <header className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[#858e9e]">
              Administration · Attendance
            </p>
            <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-[#f3f4f6] sm:text-3xl">
              Leave of Absence Requests
            </h1>
          </div>
          <button
            type="button"
            onClick={() => void loadList(true)}
            disabled={refreshing || loading}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[#232732] bg-[#111318] px-3.5 py-2 text-xs font-medium text-[#9aa3b2] transition-colors hover:border-[#343b4a] hover:text-[#f3f4f6] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>
        <StaffTabs active="loa" />
      </header>

      <section className="dossier-card p-4 sm:p-5">
        <div
          className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 sm:flex-wrap"
          role="tablist"
          aria-label="Filter LOA status"
        >
          {FILTERS.map((filter) => {
            const active = status === filter;
            const count = data?.counts?.[filter];
            const label = filter === "ALL" ? "All" : STATUS_BADGE[filter].label;
            return (
              <button
                key={filter}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setStatus(filter)}
                className={`inline-flex min-h-[38px] shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors sm:min-h-[34px] ${
                  active
                    ? "border-[#f3f4f6]/45 bg-[#1c2029] text-[#f3f4f6]"
                    : "border-transparent text-[#9aa3b2] hover:bg-[#171a21] hover:text-[#f3f4f6]"
                }`}
              >
                <span>{label}</span>
                <span className="rounded bg-[#171a21] px-1.5 py-0.5 font-mono text-[10px] text-[#858e9e]">
                  {count !== undefined ? count : "–"}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}

      {loading && !data ? (
        <SkeletonList rows={4} />
      ) : items.length === 0 ? (
        <section className="dossier-card flex flex-col items-center justify-center px-6 py-14 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#232732] bg-[#171a21] text-[#858e9e]">
            <CalendarOff className="h-5 w-5" aria-hidden="true" />
          </div>
          <h2 className="mt-4 text-base font-semibold text-[#f3f4f6]">No LOA requests</h2>
          <p className="mt-1 max-w-sm text-sm text-[#9aa3b2]">
            No leave of absence requests match this status filter.
          </p>
        </section>
      ) : (
        <div className="space-y-3">
          {items.map((item) => {
            const badge = STATUS_BADGE[item.status] ?? STATUS_BADGE.CANCELLED;
            const days = computeDurationDays(item.start_date, item.end_date);
            const isBusy = Boolean(busyById[item.id]);

            return (
              <article key={item.id} className="dossier-card space-y-3.5 p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-[#f3f4f6]">@{item.username}</span>
                      <CopyIdButton value={item.user_id} label="ID" />
                      <span
                        className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-medium ${badge.className}`}
                      >
                        {badge.label}
                      </span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-[#c9d1df]">
                      <span>
                        {item.start_date} → {item.end_date}
                      </span>
                      <span className="text-[#858e9e]">
                        ({days} day{days === 1 ? "" : "s"})
                      </span>
                    </div>
                  </div>
                  <TimestampText
                    iso={item.created_at}
                    mode="relative"
                    className="shrink-0 font-mono text-[11px] text-[#858e9e]"
                  />
                </div>

                <p className="whitespace-pre-wrap break-words rounded-lg border border-[#232732] bg-[#171a21]/70 px-3.5 py-2.5 text-sm leading-relaxed text-[#c9d1df]">
                  {item.reason}
                </p>

                {item.reviewed_by_username ? (
                  <p className="font-mono text-[11px] text-[#858e9e]">
                    Reviewed by @{item.reviewed_by_username}
                    {item.reviewed_at ? (
                      <>
                        {" "}
                        · <TimestampText iso={item.reviewed_at} mode="datetime" />
                      </>
                    ) : null}
                  </p>
                ) : null}

                {item.review_note ? (
                  <p className="whitespace-pre-wrap break-words text-xs text-[#9aa3b2]">
                    <span className="font-medium text-[#f3f4f6]">Review Note: </span>
                    {item.review_note}
                  </p>
                ) : null}

                {item.status === "PENDING" ? (
                  <div className="flex flex-col gap-2 border-t border-[#232732] pt-3.5 sm:flex-row">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleApprove(item)}
                      className="dossier-btn-primary min-h-[44px] px-4 text-xs sm:min-h-[36px]"
                    >
                      {isBusy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>Approve LOA</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => {
                        setRejectError(null);
                        setRejectTarget(item);
                      }}
                      className="dossier-btn-danger min-h-[44px] px-4 text-xs sm:min-h-[36px]"
                    >
                      <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Reject</span>
                    </button>
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}

      <ConfirmReasonModal
        open={rejectTarget !== null}
        variant="reject"
        allowEmpty
        characterName={rejectTarget ? `${rejectTarget.start_date} – ${rejectTarget.end_date}` : null}
        applicantUsername={rejectTarget?.username ?? "member"}
        title="Reject LOA Request"
        description={
          rejectTarget
            ? `Reject the leave of absence for @${rejectTarget.username} (${rejectTarget.start_date} to ${rejectTarget.end_date}). You may include an optional note sent to the member.`
            : undefined
        }
        reasonLabel="Optional Note"
        reasonPlaceholder="Optional explanation visible to the member…"
        confirmLabel="Reject LOA"
        submitting={rejectTarget ? Boolean(busyById[rejectTarget.id]) : false}
        error={rejectError}
        onClose={() => {
          if (!rejectTarget || !busyById[rejectTarget.id]) {
            setRejectTarget(null);
          }
        }}
        onConfirm={handleConfirmReject}
      />
    </div>
  );
}
