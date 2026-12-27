"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Inbox,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import type {
  ApiErrorResponse,
  AuditLogsListResponse,
  SessionUser,
} from "@/lib/types";
import { CopyIdButton } from "./CopyIdButton";
import { InlineAlert } from "./InlineAlert";
import { SkeletonList } from "./SkeletonList";
import { StaffAuthGate } from "./StaffAuthGate";
import { StaffTabs } from "./StaffTabs";
import { TimestampText } from "./TimestampText";
import { useToast } from "./ToastProvider";

const PAGE_SIZE = 25;

function formatAuditActionLabel(action: string): string {
  const map: Record<string, string> = {
    APP_APPROVED: "Application Approved",
    APP_REJECTED: "Application Rejected",
    APP_CK: "Application CK",
    APP_PROMOTED: "Application Promoted",
    APP_CLOSED: "Application Closed",
    APP_REOPENED: "Application Reopened",
    APP_RECREATED: "Ticket Recreated",
    APP_ORPHANED: "Application Orphaned",
    APP_AGREEMENT_ACCEPTED: "CK Agreement Accepted",
    APP_AGREEMENT_DECLINED: "CK Agreement Declined",
    ROSTER_PROMOTE: "Roster Role Swap",
    ROSTER_CK: "Direct Roster CK",
    ROSTER_DIVISION: "Division Updated",
    ROSTER_BULK: "Bulk Role Update",
    ROSTER_SYNC: "Forced Discord Sync",
    MEMBER_STRIKE: "Strike Issued",
    MEMBER_WARNING: "Warning Issued",
    MEMBER_COMMENDATION: "Commendation Issued",
    MEMBER_RECORD_DELETED: "Member Record Deleted",
    BLACKLIST_ADD: "Blacklist Added",
    BLACKLIST_REMOVE: "Blacklist Removed",
    SETTINGS_UPDATED: "Settings Updated",
    ROLE_REQUEST_APPROVED: "Role Request Approved",
    ROLE_REQUEST_REJECTED: "Role Request Rejected",
    LOA_APPROVED: "LOA Approved",
    LOA_REJECTED: "LOA Rejected",
    ANNOUNCEMENT_CREATED: "Announcement Created",
    ANNOUNCEMENT_UPDATED: "Announcement Updated",
    ANNOUNCEMENT_DELETED: "Announcement Deleted",
    RULES_REMINDER: "Rules Reminder Sent",
    JOB_RETRY: "Bot Job Retried",
  };
  if (map[action]) return map[action];
  return action
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
}

function summarizeDetails(details: Record<string, unknown> | null | undefined): string {
  if (!details || typeof details !== "object") return "—";
  const entries = Object.entries(details).filter(
    ([, val]) => val !== null && val !== undefined && val !== "",
  );
  if (entries.length === 0) return "—";
  return entries
    .slice(0, 3)
    .map(([key, val]) => {
      const rendered =
        typeof val === "string"
          ? val.length > 40
            ? `${val.slice(0, 37)}…`
            : val
          : typeof val === "number" || typeof val === "boolean"
            ? String(val)
            : JSON.stringify(val);
      return `${key}: ${rendered}`;
    })
    .join(" · ");
}

export function StaffLogsClient({ initialUser }: { initialUser: SessionUser | null }) {
  const { showToast } = useToast();
  const [user, setUser] = useState<SessionUser | null>(initialUser);
  const [action, setAction] = useState("");
  const [actor, setActor] = useState("");
  const [target, setTarget] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [debouncedActor, setDebouncedActor] = useState("");
  const [debouncedTarget, setDebouncedTarget] = useState("");
  const [page, setPage] = useState(1);

  const [data, setData] = useState<AuditLogsListResponse | null>(null);
  const [loading, setLoading] = useState(Boolean(initialUser));
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQ(searchInput.trim());
      setDebouncedActor(actor.trim());
      setDebouncedTarget(target.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput, actor, target]);

  const loadLogs = useCallback(
    async (silent = false) => {
      if (!user) return;
      if (silent) setRefreshing(true);
      else setLoading(true);
      setError(null);
      setForbidden(null);

      const params = new URLSearchParams({
        page: String(page),
        pageSize: String(PAGE_SIZE),
      });
      if (action) params.set("action", action);
      if (debouncedActor) params.set("actor", debouncedActor);
      if (debouncedTarget) params.set("target", debouncedTarget);
      if (debouncedQ) params.set("q", debouncedQ);

      try {
        const res = await fetch(`/api/staff/logs?${params.toString()}`, {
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
          const msg = p?.error || "Failed to load audit logs.";
          setError(msg);
          if (silent) showToast(msg, "error");
          return;
        }
        setData((await res.json()) as AuditLogsListResponse);
      } catch {
        const msg = "Network error while loading audit logs.";
        setError(msg);
        if (silent) showToast(msg, "error");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [user, page, action, debouncedActor, debouncedTarget, debouncedQ, showToast],
  );

  useEffect(() => {
    if (user) {
      void loadLogs(Boolean(data));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, page, action, debouncedActor, debouncedTarget, debouncedQ]);

  if (!user) {
    return <StaffAuthGate mode="signin" nextPath="/staff/logs" />;
  }
  if (forbidden) {
    return <StaffAuthGate mode="forbidden" nextPath="/staff/logs" message={forbidden} />;
  }

  const items = data?.items ?? [];
  const totalPages = Math.max(1, data?.totalPages ?? 1);
  const hasFilters = Boolean(action || actor.trim() || target.trim() || searchInput.trim());

  const clearFilters = () => {
    setAction("");
    setActor("");
    setTarget("");
    setSearchInput("");
    setDebouncedQ("");
    setDebouncedActor("");
    setDebouncedTarget("");
    setPage(1);
  };

  return (
    <div className="space-y-6">
      <header className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[#858e9e]">
              Administration · Accountability
            </p>
            <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-[#f3f4f6] sm:text-3xl">
              Audit Logs
            </h1>
          </div>
          <button
            type="button"
            onClick={() => void loadLogs(true)}
            disabled={refreshing || loading}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[#232732] bg-[#111318] px-3.5 py-2 text-xs font-medium text-[#9aa3b2] transition-colors hover:border-[#343b4a] hover:text-[#f3f4f6] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>
        <StaffTabs active="logs" />
      </header>

      <section className="dossier-card space-y-3 p-4 sm:p-5">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#858e9e]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              aria-label="Search audit logs"
              placeholder="Search action, label, details…"
              className="dossier-input min-h-[44px] pl-9 pr-8 sm:min-h-0"
            />
            {searchInput ? (
              <button
                type="button"
                onClick={() => setSearchInput("")}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-[#858e9e] hover:text-[#f3f4f6]"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>

          <select
            aria-label="Filter by action"
            value={action}
            onChange={(e) => {
              setAction(e.target.value);
              setPage(1);
            }}
            className="dossier-input min-h-[44px] sm:min-h-0"
          >
            <option value="">All Actions</option>
            {(data?.actions ?? []).map((act) => (
              <option key={act} value={act}>
                {formatAuditActionLabel(act)}
              </option>
            ))}
          </select>

          <input
            type="text"
            value={actor}
            onChange={(e) => setActor(e.target.value)}
            aria-label="Filter by actor"
            placeholder="Actor @username or ID"
            className="dossier-input min-h-[44px] sm:min-h-0"
          />

          <input
            type="text"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            aria-label="Filter by target"
            placeholder="Target user ID or label"
            className="dossier-input min-h-[44px] sm:min-h-0"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#858e9e]">
          <span className="font-mono">
            {data ? `${data.total} event${data.total === 1 ? "" : "s"}` : "—"}
          </span>
          {hasFilters ? (
            <button
              type="button"
              onClick={clearFilters}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-md border border-[#232732] bg-[#171a21] px-2.5 text-xs font-medium text-[#c9d1df] hover:border-[#343b4a] hover:text-[#f3f4f6]"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Clear Filters</span>
            </button>
          ) : null}
        </div>
      </section>

      {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}

      {loading && !data ? (
        <SkeletonList rows={6} />
      ) : items.length === 0 ? (
        <section className="dossier-card flex flex-col items-center justify-center px-6 py-14 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#232732] bg-[#171a21] text-[#858e9e]">
            <Inbox className="h-5 w-5" aria-hidden="true" />
          </div>
          <h2 className="mt-4 text-base font-semibold text-[#f3f4f6]">No audit events found</h2>
          <p className="mt-1 max-w-sm text-sm text-[#9aa3b2]">
            {hasFilters
              ? "Try clearing or broadening your filters."
              : "Staff actions across applications, roster, rules, LOAs, and announcements will appear here."}
          </p>
        </section>
      ) : (
        <section className={`dossier-card overflow-hidden transition-opacity ${refreshing ? "opacity-75" : ""}`}>
          {/* Desktop Table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#232732] bg-[#14171f] font-mono text-[10px] uppercase tracking-wider text-[#858e9e]">
                  <th className="px-4 py-3 font-medium">When</th>
                  <th className="px-4 py-3 font-medium">Action</th>
                  <th className="px-4 py-3 font-medium">Actor</th>
                  <th className="px-4 py-3 font-medium">Target</th>
                  <th className="px-4 py-3 font-medium">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#232732]">
                {items.map((item) => {
                  const isOpen = Boolean(expandedIds[item.id]);
                  const hasDetails =
                    item.details && typeof item.details === "object" && Object.keys(item.details).length > 0;
                  return (
                    <tr key={item.id} className="align-top transition-colors hover:bg-[#171a21]/50">
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] text-[#858e9e]">
                        <TimestampText iso={item.created_at} mode="relative" />
                      </td>
                      <td className="px-4 py-3">
                        <span className="inline-flex rounded-full border border-[#343b4a] bg-[#171a21] px-2.5 py-0.5 font-medium text-[#f3f4f6]">
                          {formatAuditActionLabel(item.action)}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-[#f3f4f6]">@{item.actor_username}</div>
                        <div className="mt-1">
                          <CopyIdButton value={item.actor_id} label={item.actor_id} />
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        {item.target_label ? (
                          <div className="font-mono text-[11px] text-[#c9d1df]">{item.target_label}</div>
                        ) : null}
                        {item.target_user_id ? (
                          <div className="mt-1">
                            <CopyIdButton value={item.target_user_id} label={item.target_user_id} />
                          </div>
                        ) : !item.target_label ? (
                          <span className="text-[#858e9e]">—</span>
                        ) : null}
                      </td>
                      <td className="max-w-xs px-4 py-3">
                        {hasDetails ? (
                          <div>
                            <button
                              type="button"
                              aria-expanded={isOpen}
                              onClick={() =>
                                setExpandedIds((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                              }
                              className="inline-flex items-center gap-1 text-left text-[11px] text-[#9aa3b2] hover:text-[#f3f4f6]"
                            >
                              <span className="line-clamp-1">{summarizeDetails(item.details)}</span>
                              {isOpen ? (
                                <ChevronUp className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              )}
                            </button>
                            {isOpen ? (
                              <pre className="mt-2 max-h-48 overflow-auto rounded-lg border border-[#232732] bg-[#0a0b0e] p-2.5 font-mono text-[10px] leading-relaxed text-[#c9d1df]">
                                {JSON.stringify(item.details, null, 2)}
                              </pre>
                            ) : null}
                          </div>
                        ) : (
                          <span className="text-[#858e9e]">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Stacked Cards */}
          <div className="divide-y divide-[#232732] md:hidden">
            {items.map((item) => {
              const isOpen = Boolean(expandedIds[item.id]);
              const hasDetails =
                item.details && typeof item.details === "object" && Object.keys(item.details).length > 0;
              return (
                <article key={item.id} className="space-y-2.5 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <span className="inline-flex rounded-full border border-[#343b4a] bg-[#171a21] px-2.5 py-0.5 text-xs font-medium text-[#f3f4f6]">
                      {formatAuditActionLabel(item.action)}
                    </span>
                    <TimestampText
                      iso={item.created_at}
                      mode="relative"
                      className="shrink-0 font-mono text-[11px] text-[#858e9e]"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#9aa3b2]">
                    <span className="font-medium text-[#f3f4f6]">@{item.actor_username}</span>
                    <CopyIdButton value={item.actor_id} label="Actor ID" />
                  </div>
                  {(item.target_label || item.target_user_id) ? (
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#9aa3b2]">
                      {item.target_label ? (
                        <span className="font-mono text-[11px] text-[#c9d1df]">
                          {item.target_label}
                        </span>
                      ) : null}
                      {item.target_user_id ? (
                        <CopyIdButton value={item.target_user_id} label="Target ID" />
                      ) : null}
                    </div>
                  ) : null}
                  {hasDetails ? (
                    <div>
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() =>
                          setExpandedIds((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                        }
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-md border border-[#232732] bg-[#171a21] px-2.5 text-[11px] text-[#c9d1df]"
                      >
                        <span>{isOpen ? "Hide details" : "Show details"}</span>
                        {isOpen ? (
                          <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                      </button>
                      {isOpen ? (
                        <pre className="mt-2 max-h-48 overflow-auto rounded-lg border border-[#232732] bg-[#0a0b0e] p-2.5 font-mono text-[10px] leading-relaxed text-[#c9d1df]">
                          {JSON.stringify(item.details, null, 2)}
                        </pre>
                      ) : null}
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        </section>
      )}

      {data && totalPages > 1 ? (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-[#232732] bg-[#111318] px-4 py-3">
          <p className="font-mono text-xs text-[#858e9e]">
            Page <span className="text-[#f3f4f6]">{data.page}</span> of{" "}
            <span className="text-[#f3f4f6]">{totalPages}</span>
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page <= 1 || refreshing}
              className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-[#232732] bg-[#171a21] px-3 text-xs font-medium text-[#9aa3b2] hover:border-[#343b4a] hover:text-[#f3f4f6] disabled:opacity-40 sm:min-h-[34px]"
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Previous</span>
            </button>
            <button
              type="button"
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={page >= totalPages || refreshing}
              className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-[#232732] bg-[#171a21] px-3 text-xs font-medium text-[#9aa3b2] hover:border-[#343b4a] hover:text-[#f3f4f6] disabled:opacity-40 sm:min-h-[34px]"
            >
              <span>Next</span>
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
