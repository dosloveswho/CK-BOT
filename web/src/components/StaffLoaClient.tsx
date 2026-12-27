"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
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

const STATUS_META: Record<LoaStatus, { label: string; className: string }> = {
  PENDING: {
    label: "Pending",
    className: "rounded-[2px] border border-[#c4a35a]/60 px-1.5 py-0.5 text-[11px] font-medium uppercase tracking-wide text-[#d1b470]",
  },
  APPROVED: {
    label: "Approved",
    className: "text-[11px] font-medium uppercase tracking-wide text-[#a8b482]",
  },
  REJECTED: {
    label: "Rejected",
    className: "text-[11px] font-medium uppercase tracking-wide text-[#d46a6a]",
  },
  CANCELLED: {
    label: "Cancelled",
    className: "text-[11px] font-medium uppercase tracking-wide text-[#8f8a7f]",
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
          <h1 className="font-display text-3xl font-bold tracking-[0.02em] text-[#ece8df] sm:text-4xl">
            Leave of Absence
          </h1>
          <button
            type="button"
            onClick={() => void loadList(true)}
            disabled={refreshing || loading}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-[2px] border border-[#2c2b28] bg-[#181816] px-3.5 py-2 text-xs font-medium text-[#b4afa3] transition-colors hover:border-[#45433e] hover:text-[#ece8df] disabled:opacity-50 sm:min-h-[36px]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>
        <StaffTabs active="loa" />
      </header>

      <div
        className="no-scrollbar flex flex-nowrap items-center gap-5 overflow-x-auto border-b border-[#2c2b28]"
        role="tablist"
        aria-label="Filter LOA status"
      >
        {FILTERS.map((filter) => {
          const active = status === filter;
          const count = data?.counts?.[filter];
          const label = filter === "ALL" ? "All" : STATUS_META[filter].label;
          return (
            <button
              key={filter}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setStatus(filter)}
              className={`-mb-px inline-flex min-h-[44px] shrink-0 items-center gap-2 whitespace-nowrap border-b-2 pb-2.5 pt-1 text-xs font-medium transition-colors sm:min-h-[38px] ${
                active
                  ? "border-[#ece8df] text-[#ece8df]"
                  : "border-transparent text-[#8f8a7f] hover:text-[#ece8df]"
              }`}
            >
              <span>{label}</span>
              <span className="font-mono text-[11px] text-[#8f8a7f]">
                {count !== undefined ? count : "–"}
              </span>
            </button>
          );
        })}
      </div>

      {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}

      {loading && !data ? (
        <SkeletonList rows={4} />
      ) : items.length === 0 ? (
        <section className="dossier-card px-6 py-14 text-center">
          <h2 className="font-display text-xl font-semibold text-[#ece8df]">No LOA requests</h2>
          <p className="mx-auto mt-1.5 max-w-sm text-sm text-[#8f8a7f]">
            No leave of absence requests match this status filter.
          </p>
        </section>
      ) : (
        <section className="dossier-card divide-y divide-[#2c2b28]">
          {items.map((item) => {
            const meta = STATUS_META[item.status] ?? STATUS_META.CANCELLED;
            const days = computeDurationDays(item.start_date, item.end_date);
            const isBusy = Boolean(busyById[item.id]);

            return (
              <article
                key={item.id}
                className="space-y-3 p-5 transition-colors hover:bg-[#1e1e1b]"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="text-sm font-semibold text-[#ece8df]">@{item.username}</span>
                      <CopyIdButton value={item.user_id} label="ID" />
                      <span className={meta.className}>{meta.label}</span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-xs text-[#b4afa3]">
                      <span>
                        {item.start_date} → {item.end_date}
                      </span>
                      <span className="text-[#8f8a7f]">
                        ({days} day{days === 1 ? "" : "s"})
                      </span>
                    </div>
                  </div>
                  <TimestampText
                    iso={item.created_at}
                    mode="relative"
                    className="shrink-0 font-mono text-[11px] text-[#8f8a7f]"
                  />
                </div>

                <p className="whitespace-pre-wrap break-words border-l-2 border-[#2c2b28] pl-3 text-sm leading-relaxed text-[#b4afa3]">
                  {item.reason}
                </p>

                {item.reviewed_by_username ? (
                  <p className="font-mono text-[11px] text-[#8f8a7f]">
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
                  <p className="whitespace-pre-wrap break-words text-xs text-[#8f8a7f]">
                    <span className="font-medium text-[#ece8df]">Review Note: </span>
                    {item.review_note}
                  </p>
                ) : null}

                {item.status === "PENDING" ? (
                  <div className="flex flex-col gap-2 pt-1 sm:flex-row">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleApprove(item)}
                      className="dossier-btn-primary min-h-[44px] px-4 text-xs sm:min-h-[36px]"
                    >
                      {isBusy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : null}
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
                      <span>Reject</span>
                    </button>
                  </div>
                ) : null}
              </article>
            );
          })}
        </section>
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
