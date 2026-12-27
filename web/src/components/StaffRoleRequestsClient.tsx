"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  UserCheck,
  X,
  XCircle,
} from "lucide-react";
import { roleColorToHex } from "@/lib/formatting";
import type {
  ApiErrorResponse,
  RoleRequestStatusFilter,
  SessionUser,
  StaffRoleRequestsListResponse,
} from "@/lib/types";
import { BotSyncBadge } from "./BotSyncBadge";
import { ConfirmReasonModal } from "./ConfirmReasonModal";
import { CopyIdButton } from "./CopyIdButton";
import { InlineAlert } from "./InlineAlert";
import { SkeletonList } from "./SkeletonList";
import { StaffAuthGate } from "./StaffAuthGate";
import { StaffTabs } from "./StaffTabs";
import { StatusBadge } from "./StatusBadge";
import { TimestampText } from "./TimestampText";
import { useToast } from "./ToastProvider";

interface StaffRoleRequestsClientProps {
  initialUser: SessionUser | null;
}

type ExtendedListResponse = StaffRoleRequestsListResponse & {
  total?: number;
  page?: number;
  totalPages?: number;
};

const FILTERS: readonly RoleRequestStatusFilter[] = ["ALL", "PENDING", "APPROVED", "REJECTED"];
const PAGE_SIZE = 20;

function notifyBadgeRefresh(): void {
  window.dispatchEvent(new Event("ck-badge-refresh"));
}

export function StaffRoleRequestsClient({ initialUser }: StaffRoleRequestsClientProps) {
  const { showToast } = useToast();
  const [user, setUser] = useState<SessionUser | null>(initialUser);
  const [urlHydrated, setUrlHydrated] = useState(false);

  const [status, setStatus] = useState<RoleRequestStatusFilter>("PENDING");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [page, setPage] = useState(1);

  const [data, setData] = useState<ExtendedListResponse | null>(null);
  const [loading, setLoading] = useState(Boolean(initialUser));
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forbiddenMessage, setForbiddenMessage] = useState<string | null>(null);

  const [roleOverrideById, setRoleOverrideById] = useState<Record<string, string>>({});
  const [busyById, setBusyById] = useState<Record<string, boolean>>({});
  const [retryingJobId, setRetryingJobId] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  const [rejectTargetId, setRejectTargetId] = useState<string | null>(null);
  const [rejectModalError, setRejectModalError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const rawStatus = (params.get("status") ?? "").toUpperCase();
    if (FILTERS.includes(rawStatus as RoleRequestStatusFilter)) {
      setStatus(rawStatus as RoleRequestStatusFilter);
    }
    const q = (params.get("q") ?? "").trim();
    setSearchInput(q);
    setDebouncedQuery(q);
    const p = Number(params.get("page"));
    if (Number.isInteger(p) && p >= 1) setPage(p);
    setUrlHydrated(true);
  }, []);

  useEffect(() => {
    if (!urlHydrated) return;
    const params = new URLSearchParams();
    if (status !== "PENDING") params.set("status", status);
    if (debouncedQuery) params.set("q", debouncedQuery);
    if (page > 1) params.set("page", String(page));
    const qs = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}`);
  }, [urlHydrated, status, debouncedQuery, page]);

  useEffect(() => {
    if (!urlHydrated) return;
    const timer = window.setTimeout(() => {
      setDebouncedQuery((prev) => {
        const next = searchInput.trim();
        if (prev !== next) setPage(1);
        return next;
      });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput, urlHydrated]);

  const fetchList = useCallback(
    async (options?: { silent?: boolean; notify?: boolean }) => {
      if (!user) return;
      if (options?.silent) setRefreshing(true);
      else setLoading(true);
      setError(null);
      setForbiddenMessage(null);

      const params = new URLSearchParams({
        status,
        page: String(page),
        pageSize: String(PAGE_SIZE),
      });
      if (debouncedQuery) params.set("q", debouncedQuery);

      try {
        const res = await fetch(`/api/staff/role-requests?${params.toString()}`, {
          cache: "no-store",
          credentials: "same-origin",
        });

        if (res.status === 401) {
          setUser(null);
          return;
        }
        if (res.status === 403) {
          const payload = (await res.json().catch(() => null)) as ApiErrorResponse | null;
          setForbiddenMessage(payload?.error || "Staff role required.");
          return;
        }
        if (!res.ok) {
          const payload = (await res.json().catch(() => null)) as ApiErrorResponse | null;
          const msg = payload?.error || "Failed to load role requests.";
          setError(msg);
          if (options?.notify) showToast(msg, "error");
          return;
        }

        const payload = (await res.json()) as ExtendedListResponse;
        setData(payload);
        if (options?.notify) showToast("Role requests refreshed.", "info");
      } catch {
        const msg = "Network error while loading role requests.";
        setError(msg);
        if (options?.notify) showToast(msg, "error");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [user, status, debouncedQuery, page, showToast],
  );

  useEffect(() => {
    if (user && urlHydrated) void fetchList();
  }, [user, urlHydrated, fetchList]);

  // Auto-poll every 4s while tab is visible and any visible job is queued or processing.
  const hasActiveJob =
    data?.items.some(
      (item) => item.latestJob?.status === "PENDING" || item.latestJob?.status === "PROCESSING",
    ) ?? false;

  useEffect(() => {
    if (!hasActiveJob || !user) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void fetchList({ silent: true });
      }
    }, 4000);
    return () => window.clearInterval(timer);
  }, [hasActiveJob, user, fetchList]);

  const handleApprove = async (requestId: string, defaultRoleId: string) => {
    if (busyById[requestId]) return;
    setBusyById((prev) => ({ ...prev, [requestId]: true }));
    try {
      const finalRoleId = roleOverrideById[requestId] || defaultRoleId;
      const res = await fetch(`/api/staff/role-requests/${encodeURIComponent(requestId)}/approve`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roleId: finalRoleId }),
      });

      if (res.status === 401) {
        setUser(null);
        return;
      }
      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        showToast(payload?.error || "Failed to approve role request.", "error");
        return;
      }

      showToast("Role request approved! Bot role swap queued.", "success");
      notifyBadgeRefresh();
      await fetchList({ silent: true });
    } catch {
      showToast("Network error while approving role request.", "error");
    } finally {
      setBusyById((prev) => {
        const next = { ...prev };
        delete next[requestId];
        return next;
      });
    }
  };

  const handleConfirmReject = async (reviewNote: string) => {
    if (!rejectTargetId || busyById[rejectTargetId]) return;
    const targetId = rejectTargetId;
    setBusyById((prev) => ({ ...prev, [targetId]: true }));
    setRejectModalError(null);

    try {
      const res = await fetch(`/api/staff/role-requests/${encodeURIComponent(targetId)}/reject`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reviewNote }),
      });

      if (res.status === 401) {
        setRejectTargetId(null);
        setUser(null);
        return;
      }
      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        setRejectModalError(payload?.error || "Failed to reject role request.");
        return;
      }

      setRejectTargetId(null);
      showToast("Role request rejected. Notification DM queued.", "success");
      notifyBadgeRefresh();
      await fetchList({ silent: true });
    } catch {
      setRejectModalError("Network error while rejecting role request.");
    } finally {
      setBusyById((prev) => {
        const next = { ...prev };
        delete next[targetId];
        return next;
      });
    }
  };

  const handleRetryJob = async (jobId: string) => {
    if (retryingJobId) return;
    setRetryingJobId(jobId);
    try {
      const res = await fetch(`/api/staff/jobs/${encodeURIComponent(jobId)}/retry`, {
        method: "POST",
        credentials: "same-origin",
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        showToast(payload?.error || "Failed to retry bot job.", "error");
        return;
      }
      showToast("Bot sync job re-queued.", "info");
      await fetchList({ silent: true });
    } catch {
      showToast("Network error while retrying job.", "error");
    } finally {
      setRetryingJobId(null);
    }
  };

  if (!user) {
    return <StaffAuthGate mode="signin" nextPath="/staff/roles" />;
  }

  if (forbiddenMessage) {
    return <StaffAuthGate mode="forbidden" nextPath="/staff/roles" message={forbiddenMessage} />;
  }

  const roleMap = new Map((data?.allowlistedRoles ?? []).map((r) => [r.role_id, r]));
  const totalPages = Math.max(1, data?.totalPages ?? 1);
  const rejectTarget = data?.items.find((r) => r.id === rejectTargetId) ?? null;

  return (
    <div className="space-y-4 sm:space-y-6">
      <header>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[#858e9e]">
              Administration · Promotions &amp; Ranks
            </p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[#f3f4f6] sm:text-3xl">
              Staff Role Requests
            </h1>
          </div>

          <button
            type="button"
            onClick={() => void fetchList({ silent: true, notify: true })}
            disabled={refreshing || loading}
            className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg border border-[#232732] bg-[#111318] px-3.5 py-2 text-xs font-medium text-[#9aa3b2] hover:border-[#343b4a] hover:text-[#f3f4f6] disabled:opacity-50 sm:min-h-[36px] sm:w-auto sm:shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>
        <StaffTabs active="roles" />
      </header>

      {error && data ? <InlineAlert variant="error">{error}</InlineAlert> : null}

      <section className="dossier-card space-y-4 p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div
            className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0"
            role="tablist"
            aria-label="Filter role requests by status"
          >
            {FILTERS.map((filter) => {
              const active = status === filter;
              const count = data?.counts[filter];
              const label =
                filter === "ALL"
                  ? "All"
                  : filter === "PENDING"
                    ? "Pending"
                    : filter === "APPROVED"
                      ? "Approved"
                      : "Rejected";
              return (
                <button
                  key={filter}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setStatus(filter);
                    setPage(1);
                  }}
                  className={`inline-flex min-h-[40px] shrink-0 items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors sm:min-h-0 ${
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

          <div className="relative w-full sm:w-64">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#858e9e]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              aria-label="Search role requests"
              placeholder="Search @user, role, reason…"
              className="dossier-input min-h-[44px] pl-9 pr-9 text-base sm:min-h-0 sm:text-xs"
            />
            {searchInput ? (
              <button
                type="button"
                onClick={() => {
                  setSearchInput("");
                  setDebouncedQuery("");
                  setPage(1);
                }}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-[#858e9e] hover:text-[#f3f4f6]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>
        </div>

        <div className="space-y-3">
          {loading && !data ? (
            <SkeletonList rows={4} />
          ) : error && !data ? (
            <InlineAlert variant="error">{error}</InlineAlert>
          ) : data && data.items.length === 0 ? (
            <div className="py-10 text-center">
              <p className="text-sm text-[#9aa3b2]">
                {debouncedQuery
                  ? "No role requests match your search."
                  : "No role requests in this view."}
              </p>
              {debouncedQuery ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput("");
                    setDebouncedQuery("");
                    setPage(1);
                  }}
                  className="mt-4 inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[#343b4a] bg-[#f3f4f6] px-3.5 py-1.5 text-xs font-semibold text-[#0a0b0e] hover:bg-[#e5e7eb] sm:min-h-0"
                >
                  <X className="h-3.5 w-3.5" />
                  <span>Clear Search</span>
                </button>
              ) : null}
            </div>
          ) : (
            data?.items.map((req) => {
              const selectedOverride = roleOverrideById[req.id] || req.requested_role_id;
              const isOverridden = selectedOverride !== req.requested_role_id;
              const overrideRoleName = roleMap.get(selectedOverride)?.name ?? null;
              const isRowBusy = Boolean(busyById[req.id]);
              const isExpanded = Boolean(expandedIds[req.id]);

              return (
                <article
                  key={req.id}
                  className="rounded-xl border border-[#232732] bg-[#171a21]/60 p-4 sm:p-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[#f3f4f6]">
                          @{req.username}
                        </span>
                        <CopyIdButton value={req.user_id} label="Discord User ID" />
                        <StatusBadge status={req.status} />
                        <BotSyncBadge
                          status={req.latestJob?.status}
                          hasError={Boolean(req.latestJob?.last_error)}
                        />
                      </div>

                      <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs text-[#f3f4f6]">
                        <span className="rounded border border-[#232732] bg-[#111318] px-2 py-1 text-[#9aa3b2]">
                          {req.current_role_name || "No rank role"}
                        </span>
                        <ArrowRight className="h-3.5 w-3.5 text-[#858e9e]" aria-hidden="true" />
                        <span className="inline-flex items-center gap-1.5 rounded border border-[#343b4a] bg-[#111318] px-2 py-1 font-medium">
                          <span
                            className="h-2 w-2 rounded-full"
                            style={{
                              backgroundColor: roleColorToHex(
                                roleMap.get(req.requested_role_id)?.color ?? 0,
                              ),
                            }}
                          />
                          <span>{req.requested_role_name}</span>
                        </span>
                        {req.application_id ? (
                          <Link
                            href={`/staff/applications/${req.application_id}`}
                            className="font-mono text-[11px] text-[#e7b455] hover:underline"
                          >
                            View Dossier →
                          </Link>
                        ) : null}
                      </div>

                      <p className="mt-3 whitespace-pre-wrap break-words text-xs leading-relaxed text-[#c9d1df]">
                        {req.reason}
                      </p>

                      {req.review_note ? (
                        <p className="mt-2 whitespace-pre-wrap break-words text-xs text-[#9aa3b2]">
                          <span className="font-medium text-[#f3f4f6]">Staff Note: </span>
                          {req.review_note}
                        </p>
                      ) : null}

                      {req.latestJob?.last_error ? (
                        <p className="mt-2 font-mono text-[11px] text-[#e7b455]">
                          Sync note: {req.latestJob.last_error}
                        </p>
                      ) : null}
                    </div>

                    <div className="flex shrink-0 flex-col items-end gap-2">
                      <TimestampText
                        iso={req.created_at}
                        mode="relative"
                        className="font-mono text-[11px] text-[#858e9e]"
                      />
                      {req.latestJob?.status === "FAILED" ? (
                        <button
                          type="button"
                          onClick={() => void handleRetryJob(req.latestJob!.id)}
                          disabled={retryingJobId === req.latestJob.id}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#d99a2b]/50 bg-[#d99a2b]/12 px-2.5 py-1.5 text-xs font-medium text-[#ecc16b] hover:bg-[#d99a2b]/20 disabled:opacity-50 sm:min-h-0"
                        >
                          <RotateCcw className="h-3 w-3" aria-hidden="true" />
                          <span>Retry Sync</span>
                        </button>
                      ) : null}
                      {req.status === "PENDING" ? (
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          onClick={() =>
                            setExpandedIds((prev) => ({ ...prev, [req.id]: !prev[req.id] }))
                          }
                          className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-[#232732] bg-[#111318] px-3 py-1.5 text-xs font-medium text-[#f3f4f6] md:hidden"
                        >
                          <span>Manage</span>
                          {isExpanded ? (
                            <ChevronUp className="h-3.5 w-3.5 text-[#858e9e]" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5 text-[#858e9e]" />
                          )}
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {req.status === "PENDING" ? (
                    <div
                      className={`mt-4 border-t border-[#232732] pt-3.5 ${
                        isExpanded ? "flex" : "hidden md:flex"
                      } flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center`}
                    >
                      {data.allowlistedRoles.length > 0 ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            aria-label={`Final role to grant for ${req.username}`}
                            value={selectedOverride}
                            disabled={isRowBusy}
                            onChange={(e) =>
                              setRoleOverrideById((prev) => ({ ...prev, [req.id]: e.target.value }))
                            }
                            className={`dossier-input min-h-[44px] w-full py-1.5 text-base sm:min-h-0 sm:w-auto sm:min-w-[190px] sm:text-xs ${
                              isOverridden ? "border-[#d99a2b]/60" : ""
                            }`}
                          >
                            {data.allowlistedRoles.map((role) => (
                              <option key={role.role_id} value={role.role_id}>
                                {role.name}
                                {role.role_id === req.requested_role_id ? " (Requested)" : ""}
                              </option>
                            ))}
                          </select>
                          {isOverridden && overrideRoleName ? (
                            <span className="rounded-full border border-[#d99a2b]/45 bg-[#d99a2b]/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#e7b455]">
                              Override → {overrideRoleName}
                            </span>
                          ) : null}
                        </div>
                      ) : null}

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleApprove(req.id, req.requested_role_id)}
                          disabled={isRowBusy}
                          className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#343b4a] bg-[#f3f4f6] px-3.5 py-1.5 text-xs font-semibold text-[#0a0b0e] hover:bg-[#e5e7eb] disabled:opacity-45 sm:min-h-0 sm:flex-none"
                        >
                          {isRowBusy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          <span>Approve &amp; Swap Role</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setRejectModalError(null);
                            setRejectTargetId(req.id);
                          }}
                          disabled={isRowBusy}
                          className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#b43b40] bg-[#b43b40] px-3.5 py-1.5 text-xs font-semibold text-[#f3f4f6] hover:bg-[#c5444a] disabled:opacity-45 sm:min-h-0 sm:flex-none"
                        >
                          <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Reject</span>
                        </button>
                      </div>
                    </div>
                  ) : null}
                </article>
              );
            })
          )}
        </div>
      </section>

      {data && totalPages > 1 ? (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-[#232732] bg-[#111318] px-4 py-3">
          <p className="font-mono text-xs text-[#858e9e]">
            Page <span className="text-[#f3f4f6]">{data.page ?? page}</span> of{" "}
            <span className="text-[#f3f4f6]">{totalPages}</span>
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page <= 1 || refreshing}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-[#232732] bg-[#171a21] px-3 py-1.5 text-xs font-medium text-[#9aa3b2] hover:text-[#f3f4f6] disabled:opacity-40 sm:min-h-0"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              <span>Previous</span>
            </button>
            <button
              type="button"
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={page >= totalPages || refreshing}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-[#232732] bg-[#171a21] px-3 py-1.5 text-xs font-medium text-[#9aa3b2] hover:text-[#f3f4f6] disabled:opacity-40 sm:min-h-0"
            >
              <span>Next</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      ) : null}

      <ConfirmReasonModal
        open={rejectTarget !== null}
        variant="reject"
        title="Reject Role Request"
        description={
          rejectTarget
            ? `Reject @${rejectTarget.username}'s request for ${rejectTarget.requested_role_name}. This note is logged and sent to the member via DM.`
            : undefined
        }
        reasonLabel="Rejection Note"
        reasonPlaceholder="Explain why this rank request was declined..."
        confirmLabel="Confirm Rejection"
        characterName={rejectTarget?.requested_role_name ?? null}
        applicantUsername={rejectTarget?.username ?? "member"}
        submitting={rejectTargetId !== null && Boolean(busyById[rejectTargetId])}
        error={rejectModalError}
        onClose={() => {
          if (!rejectTargetId || !busyById[rejectTargetId]) setRejectTargetId(null);
        }}
        onConfirm={handleConfirmReject}
      />
    </div>
  );
}
