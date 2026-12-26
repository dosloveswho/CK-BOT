"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  UserCheck,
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
import { DiscordMark } from "./DiscordMark";
import { StatusBadge } from "./StatusBadge";
import { TimestampText } from "./TimestampText";

interface StaffRoleRequestsClientProps {
  initialUser: SessionUser | null;
}

const FILTERS: readonly RoleRequestStatusFilter[] = ["ALL", "PENDING", "APPROVED", "REJECTED"];

export function StaffRoleRequestsClient({ initialUser }: StaffRoleRequestsClientProps) {
  const [user, setUser] = useState<SessionUser | null>(initialUser);
  const [status, setStatus] = useState<RoleRequestStatusFilter>("PENDING");
  const [data, setData] = useState<StaffRoleRequestsListResponse | null>(null);
  const [loading, setLoading] = useState(Boolean(initialUser));
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forbiddenMessage, setForbiddenMessage] = useState<string | null>(null);

  const [roleOverrideById, setRoleOverrideById] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [retryingJobId, setRetryingJobId] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);

  const [rejectTargetId, setRejectTargetId] = useState<string | null>(null);
  const [rejectModalError, setRejectModalError] = useState<string | null>(null);

  const fetchList = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!user) return;
      if (options?.silent) setRefreshing(true);
      else setLoading(true);
      setError(null);
      setForbiddenMessage(null);

      try {
        const res = await fetch(`/api/staff/role-requests?status=${status}`, {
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
          setError(payload?.error || "Failed to load role requests.");
          return;
        }

        const payload = (await res.json()) as StaffRoleRequestsListResponse;
        setData(payload);
      } catch {
        setError("Network error while loading role requests.");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [user, status],
  );

  useEffect(() => {
    if (user) void fetchList();
  }, [user, fetchList]);

  // Auto-poll every 4s while any visible job is queued or processing.
  const hasActiveJob =
    data?.items.some(
      (item) => item.latestJob?.status === "PENDING" || item.latestJob?.status === "PROCESSING",
    ) ?? false;

  useEffect(() => {
    if (!hasActiveJob || !user) return;
    const timer = window.setInterval(() => {
      void fetchList({ silent: true });
    }, 4000);
    return () => window.clearInterval(timer);
  }, [hasActiveJob, user, fetchList]);

  const handleApprove = async (requestId: string, defaultRoleId: string) => {
    if (busyId) return;
    setBusyId(requestId);
    setBannerSuccess(null);
    setBannerError(null);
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
        setBannerError(payload?.error || "Failed to approve role request.");
        return;
      }

      setBannerSuccess("Role request approved! Bot role swap has been queued.");
      await fetchList({ silent: true });
    } catch {
      setBannerError("Network error while approving role request.");
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmReject = async (reviewNote: string) => {
    if (!rejectTargetId || busyId) return;
    const targetId = rejectTargetId;
    setBusyId(targetId);
    setRejectModalError(null);
    setBannerSuccess(null);
    setBannerError(null);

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
      setBannerSuccess("Role request rejected. Notification DM queued.");
      await fetchList({ silent: true });
    } catch {
      setRejectModalError("Network error while rejecting role request.");
    } finally {
      setBusyId(null);
    }
  };

  const handleRetryJob = async (jobId: string) => {
    if (retryingJobId) return;
    setRetryingJobId(jobId);
    setBannerError(null);
    try {
      const res = await fetch(`/api/staff/jobs/${encodeURIComponent(jobId)}/retry`, {
        method: "POST",
        credentials: "same-origin",
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        setBannerError(payload?.error || "Failed to retry bot job.");
        return;
      }
      await fetchList({ silent: true });
    } catch {
      setBannerError("Network error while retrying job.");
    } finally {
      setRetryingJobId(null);
    }
  };

  if (!user) {
    return (
      <section className="dossier-card mx-auto max-w-lg p-8 text-center">
        <h1 className="text-xl font-semibold text-[#f3f4f6]">Staff Sign In Required</h1>
        <a
          href="/api/auth/login?next=/staff/roles"
          className="mt-5 inline-flex items-center gap-2 rounded-lg border border-[#343b4a] bg-[#f3f4f6] px-5 py-2.5 text-sm font-semibold text-[#0a0b0e] hover:bg-white"
        >
          <DiscordMark className="h-4 w-4" />
          <span>Sign in as Staff</span>
        </a>
      </section>
    );
  }

  if (forbiddenMessage) {
    return (
      <section className="dossier-card mx-auto max-w-lg p-8 text-center">
        <ShieldAlert className="mx-auto h-8 w-8 text-[#d94f56]" />
        <h1 className="mt-3 text-lg font-semibold text-[#f3f4f6]">Access Restricted</h1>
        <p className="mt-2 text-sm text-[#9aa3b2]">{forbiddenMessage}</p>
      </section>
    );
  }

  const roleColorMap = new Map(
    (data?.allowlistedRoles ?? []).map((r) => [r.role_id, roleColorToHex(r.color)]),
  );

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[#697282]">
            Administration · Promotions &amp; Ranks
          </p>
          <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-[#f3f4f6] sm:text-3xl">
            Staff Role Requests
          </h1>
          <div className="mt-3 inline-flex items-center gap-1 rounded-lg border border-[#232732] bg-[#111318] p-1">
            <Link
              href="/staff"
              className="rounded-md px-3 py-1 text-xs font-medium text-[#9aa3b2] transition-colors hover:text-[#f3f4f6]"
            >
              Applications
            </Link>
            <span className="rounded-md bg-[#1c2029] px-3 py-1 text-xs font-medium text-[#f3f4f6]">
              Role Requests
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void fetchList({ silent: true })}
          disabled={refreshing || loading}
          className="inline-flex items-center gap-2 rounded-lg border border-[#232732] bg-[#111318] px-3.5 py-2 text-xs font-medium text-[#9aa3b2] hover:border-[#343b4a] hover:text-[#f3f4f6] disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
          <span>Refresh</span>
        </button>
      </header>

      {bannerSuccess ? (
        <div className="flex items-start gap-2 rounded-lg border border-[#34a874]/35 bg-[#34a874]/10 px-4 py-3 text-xs text-[#7fd1aa]">
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{bannerSuccess}</span>
        </div>
      ) : null}

      {bannerError ? (
        <div className="flex items-start gap-2 rounded-lg border border-[#d94f56]/35 bg-[#d94f56]/10 px-4 py-3 text-xs text-[#e6787d]">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{bannerError}</span>
        </div>
      ) : null}

      <section className="dossier-card p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-1.5" role="tablist">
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
                onClick={() => setStatus(filter)}
                className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? "border-[#343b4a] bg-[#1c2029] text-[#f3f4f6]"
                    : "border-transparent text-[#9aa3b2] hover:bg-[#171a21] hover:text-[#f3f4f6]"
                }`}
              >
                <span>{label}</span>
                <span className="rounded bg-[#171a21] px-1.5 py-0.5 font-mono text-[10px] text-[#697282]">
                  {count !== undefined ? count : "–"}
                </span>
              </button>
            );
          })}
        </div>

        <div className="mt-4 space-y-3">
          {loading && !data ? (
            <div className="flex items-center justify-center gap-2 py-12 text-sm text-[#9aa3b2]">
              <Loader2 className="h-4 w-4 animate-spin text-[#d99a2b]" />
              <span>Loading role requests…</span>
            </div>
          ) : error && !data ? (
            <p className="py-8 text-center text-sm text-[#e6787d]">{error}</p>
          ) : data && data.items.length === 0 ? (
            <p className="py-10 text-center text-sm text-[#9aa3b2]">
              No role requests in this view.
            </p>
          ) : (
            data?.items.map((req) => {
              const selectedOverride = roleOverrideById[req.id] || req.requested_role_id;
              return (
                <article
                  key={req.id}
                  className="rounded-lg border border-[#232732] bg-[#171a21]/60 p-4 sm:p-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[#f3f4f6]">
                          @{req.username}
                        </span>
                        <span className="font-mono text-[11px] text-[#697282]">{req.user_id}</span>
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
                        <ArrowRight className="h-3.5 w-3.5 text-[#697282]" />
                        <span className="inline-flex items-center gap-1.5 rounded border border-[#343b4a] bg-[#111318] px-2 py-1 font-medium">
                          <span
                            className="h-2 w-2 rounded-full"
                            style={{
                              backgroundColor: roleColorMap.get(req.requested_role_id) ?? "#94a3b8",
                            }}
                          />
                          <span>{req.requested_role_name}</span>
                        </span>
                        {req.application_id ? (
                          <Link
                            href={`/staff/applications/${req.application_id}`}
                            className="font-mono text-[11px] text-[#d99a2b] hover:underline"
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
                        className="font-mono text-[11px] text-[#697282]"
                      />
                      {req.latestJob?.status === "FAILED" ? (
                        <button
                          type="button"
                          onClick={() => void handleRetryJob(req.latestJob!.id)}
                          disabled={retryingJobId === req.latestJob.id}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#d99a2b]/50 bg-[#d99a2b]/12 px-2.5 py-1.5 text-xs font-medium text-[#ecc16b] hover:bg-[#d99a2b]/20 disabled:opacity-50"
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>Retry Sync</span>
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {req.status === "PENDING" ? (
                    <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[#232732] pt-3.5">
                      {data.allowlistedRoles.length > 0 ? (
                        <select
                          aria-label="Final role to grant"
                          value={selectedOverride}
                          onChange={(e) =>
                            setRoleOverrideById((prev) => ({ ...prev, [req.id]: e.target.value }))
                          }
                          className="dossier-input w-auto min-w-[180px] py-1.5 text-xs"
                        >
                          {data.allowlistedRoles.map((role) => (
                            <option key={role.role_id} value={role.role_id}>
                              {role.name}
                            </option>
                          ))}
                        </select>
                      ) : null}

                      <button
                        type="button"
                        onClick={() => void handleApprove(req.id, req.requested_role_id)}
                        disabled={busyId !== null}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#34a874] bg-[#34a874] px-3 py-1.5 text-xs font-semibold text-[#0a0b0e] hover:bg-[#3eb882] disabled:opacity-45"
                      >
                        {busyId === req.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <UserCheck className="h-3.5 w-3.5" />
                        )}
                        <span>Approve &amp; Swap Role</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setRejectModalError(null);
                          setRejectTargetId(req.id);
                        }}
                        disabled={busyId !== null}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#d94f56]/50 bg-[#d94f56]/12 px-3 py-1.5 text-xs font-semibold text-[#e6787d] hover:bg-[#d94f56]/20 disabled:opacity-45"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        <span>Reject</span>
                      </button>
                    </div>
                  ) : null}
                </article>
              );
            })
          )}
        </div>
      </section>

      <ConfirmReasonModal
        open={rejectTargetId !== null}
        variant="reject"
        characterName={
          data?.items.find((r) => r.id === rejectTargetId)?.requested_role_name ?? null
        }
        applicantUsername={
          data?.items.find((r) => r.id === rejectTargetId)?.username ?? "member"
        }
        submitting={busyId !== null}
        error={rejectModalError}
        onClose={() => {
          if (!busyId) setRejectTargetId(null);
        }}
        onConfirm={handleConfirmReject}
      />
    </div>
  );
}
