"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Download,
  Inbox,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import { formatStatusLabel } from "@/lib/formatting";
import type {
  ApiErrorResponse,
  ApplicationStatusFilter,
  SessionUser,
  StaffApplicationsListResponse,
  StaffMetricsResponse,
} from "@/lib/types";
import { STAFF_STATUS_FILTERS } from "@/lib/validation";
import { BotSyncBadge } from "./BotSyncBadge";
import { DiscordMark } from "./DiscordMark";
import { StaffTabs } from "./StaffTabs";
import { StatusBadge } from "./StatusBadge";
import { TimestampText } from "./TimestampText";

interface StaffQueueClientProps {
  initialUser: SessionUser | null;
}

const PAGE_SIZE = 20;

function filterLabel(filter: ApplicationStatusFilter): string {
  return filter === "ALL" ? "All" : formatStatusLabel(filter);
}

function shortId(id: string): string {
  return id.slice(0, 8).toUpperCase();
}

export function StaffQueueClient({ initialUser }: StaffQueueClientProps) {
  const [user, setUser] = useState<SessionUser | null>(initialUser);
  const [status, setStatus] = useState<ApplicationStatusFilter>("ALL");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [page, setPage] = useState(1);

  const [data, setData] = useState<StaffApplicationsListResponse | null>(null);
  const [metrics, setMetrics] = useState<StaffMetricsResponse | null>(null);
  const [loading, setLoading] = useState(Boolean(initialUser));
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forbiddenMessage, setForbiddenMessage] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery((prev) => {
        const next = searchInput.trim();
        if (prev !== next) {
          setPage(1);
        }
        return next;
      });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const fetchQueue = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!user) return;
      if (options?.silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);
      setForbiddenMessage(null);

      const params = new URLSearchParams({
        status,
        page: String(page),
        pageSize: String(PAGE_SIZE),
      });
      if (debouncedQuery) {
        params.set("q", debouncedQuery);
      }

      try {
        const res = await fetch(`/api/staff/applications?${params.toString()}`, {
          cache: "no-store",
          credentials: "same-origin",
        });

        if (res.status === 401) {
          setUser(null);
          return;
        }

        if (res.status === 403) {
          const payload = (await res.json().catch(() => null)) as ApiErrorResponse | null;
          setForbiddenMessage(
            payload?.error || "You do not have the required staff role to view this queue.",
          );
          setData(null);
          return;
        }

        if (!res.ok) {
          const payload = (await res.json().catch(() => null)) as ApiErrorResponse | null;
          setError(payload?.error || "Failed to load staff review queue.");
          return;
        }

        const payload = (await res.json()) as StaffApplicationsListResponse;
        setData(payload);
      } catch {
        setError("Network error while loading the staff review queue.");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [user, status, debouncedQuery, page],
  );

  useEffect(() => {
    if (user) {
      void fetchQueue({ silent: Boolean(data) });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, status, debouncedQuery, page]);

  if (!user) {
    return (
      <section className="dossier-card mx-auto max-w-lg p-8 text-center sm:p-10">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-[#232732] bg-[#171a21] text-[#d99a2b]">
          <ShieldCheck className="h-5 w-5" aria-hidden="true" />
        </div>
        <h1 className="mt-5 text-xl font-semibold tracking-tight text-[#f3f4f6]">
          Staff Authentication Required
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-[#9aa3b2]">
          Sign in with an authorized staff Discord account to inspect incoming recruitment
          dossiers, manage decisions, and monitor bot sync jobs.
        </p>
        <div className="mt-7">
          <a
            href="/api/auth/login?next=/staff"
            className="inline-flex items-center justify-center gap-2.5 rounded-lg border border-[#343b4a] bg-[#f3f4f6] px-5 py-2.5 text-sm font-semibold text-[#0a0b0e] transition-colors hover:bg-[#e5e7eb]"
          >
            <DiscordMark className="h-4 w-4" />
            <span>Sign in as Staff</span>
          </a>
        </div>
      </section>
    );
  }

  if (forbiddenMessage) {
    return (
      <section className="dossier-card mx-auto max-w-lg p-8 text-center sm:p-10">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-[#d94f56]/35 bg-[#d94f56]/10 text-[#e6787d]">
          <ShieldAlert className="h-5 w-5" aria-hidden="true" />
        </div>
        <h1 className="mt-5 text-xl font-semibold tracking-tight text-[#f3f4f6]">
          Access Restricted
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-[#9aa3b2]">{forbiddenMessage}</p>
        <div className="mt-7 flex flex-wrap justify-center gap-3">
          <Link
            href="/apply"
            className="rounded-lg border border-[#343b4a] bg-[#171a21] px-4 py-2 text-sm font-medium text-[#f3f4f6] transition-colors hover:bg-[#1f232d]"
          >
            Go to Apply Portal
          </Link>
          <button
            type="button"
            onClick={() => void fetchQueue()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#232732] bg-[#111318] px-4 py-2 text-sm font-medium text-[#9aa3b2] transition-colors hover:border-[#343b4a] hover:text-[#f3f4f6]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Re-check Roles</span>
          </button>
        </div>
      </section>
    );
  }

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    void fetch("/api/staff/metrics", { cache: "no-store", credentials: "same-origin" })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: StaffMetricsResponse | null) => {
        if (!cancelled && json) setMetrics(json);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [user]);

  const counts = data?.counts;
  const items = data?.items ?? [];
  const totalPages = Math.max(1, data?.totalPages ?? 1);
  const startIndex = data && data.total > 0 ? (data.page - 1) * data.pageSize + 1 : 0;
  const endIndex = data && data.total > 0 ? Math.min(data.total, data.page * data.pageSize) : 0;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[#697282]">
            Administration · Live Queue
          </p>
          <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-[#f3f4f6] sm:text-3xl">
            Staff Review Queue
          </h1>
          <StaffTabs active="applications" />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href="/api/staff/export"
            className="inline-flex items-center gap-2 rounded-lg border border-[#232732] bg-[#111318] px-3.5 py-2 text-xs font-medium text-[#9aa3b2] transition-colors hover:border-[#343b4a] hover:text-[#f3f4f6]"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export CSV</span>
          </a>
          <button
            type="button"
            onClick={() => void fetchQueue({ silent: true })}
            disabled={refreshing || loading}
            className="inline-flex items-center gap-2 rounded-lg border border-[#232732] bg-[#111318] px-3.5 py-2 text-xs font-medium text-[#9aa3b2] transition-colors hover:border-[#343b4a] hover:text-[#f3f4f6] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>
      </header>

      {/* Summary Counts Strip */}
      <section aria-label="Queue totals" className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <CountCard label="Pending" value={counts?.PENDING} accent="amber" />
        <CountCard label="Approved" value={counts?.APPROVED} accent="emerald" />
        <CountCard label="Rejected" value={counts?.REJECTED} accent="crimson" />
        <CountCard label="CK" value={counts?.CK} accent="deepRed" />
        <CountCard label="Total" value={counts?.ALL} accent="slate" className="col-span-2 sm:col-span-1" />
      </section>

      {metrics ? (
        <section className="grid gap-3 sm:grid-cols-3">
          <div className="dossier-card px-4 py-3">
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#697282]">
              Avg Review Time
            </p>
            <p className="mt-1 font-mono text-lg font-semibold text-[#f3f4f6]">
              {metrics.avgReviewHours !== null ? `${metrics.avgReviewHours}h` : "—"}
            </p>
          </div>
          <div className="dossier-card px-4 py-3">
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#697282]">
              Promotions / Role Swaps
            </p>
            <p className="mt-1 font-mono text-lg font-semibold text-[#f3f4f6]">
              {metrics.promotionsCount}
            </p>
          </div>
          <div className="dossier-card px-4 py-3">
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#697282]">
              Top Reviewer
            </p>
            <p className="mt-1 truncate text-sm font-semibold text-[#f3f4f6]">
              {metrics.topReviewers[0]
                ? `@${metrics.topReviewers[0].username} (${metrics.topReviewers[0].count})`
                : "—"}
            </p>
          </div>
        </section>
      ) : null}

      {/* Filter Tabs + Search */}
      <section className="dossier-card space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Filter by status">
          {STAFF_STATUS_FILTERS.map((filter) => {
            const active = status === filter;
            const count = counts?.[filter];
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
                className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? "border-[#343b4a] bg-[#1c2029] text-[#f3f4f6]"
                    : "border-transparent bg-transparent text-[#9aa3b2] hover:bg-[#171a21] hover:text-[#f3f4f6]"
                }`}
              >
                <span>{filterLabel(filter)}</span>
                <span
                  className={`rounded px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${
                    active ? "bg-[#232732] text-[#f3f4f6]" : "bg-[#171a21] text-[#697282]"
                  }`}
                >
                  {count !== undefined ? count : "–"}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-sm">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#697282]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search character, @username, or Discord ID…"
              aria-label="Search applications"
              className="dossier-input pl-9 pr-9"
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
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-[#697282] hover:text-[#f3f4f6]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>

          {data ? (
            <p className="font-mono text-xs text-[#697282]">
              {data.total === 0
                ? "0 results"
                : `Showing ${startIndex}–${endIndex} of ${data.total}`}
            </p>
          ) : null}
        </div>
      </section>

      {error ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-[#d94f56]/35 bg-[#d94f56]/10 px-4 py-3 text-sm text-[#e6787d]"
        >
          <div className="flex items-center gap-2.5">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => void fetchQueue()}
            className="shrink-0 rounded border border-[#d94f56]/40 px-2.5 py-1 text-xs font-medium text-[#f3f4f6] hover:bg-[#d94f56]/20"
          >
            Retry
          </button>
        </div>
      ) : null}

      {/* Table (Desktop) / Stacked Cards (Mobile) */}
      {loading ? (
        <div className="dossier-card space-y-3 p-5">
          {[1, 2, 3, 4, 5].map((n) => (
            <div key={n} className="h-14 animate-pulse rounded-lg bg-[#171a21]" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="dossier-card flex flex-col items-center justify-center px-6 py-16 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#232732] bg-[#171a21] text-[#697282]">
            <Inbox className="h-5 w-5" aria-hidden="true" />
          </div>
          <h2 className="mt-4 text-base font-semibold text-[#f3f4f6]">No matching dossiers</h2>
          <p className="mt-1 max-w-sm text-sm text-[#9aa3b2]">
            {debouncedQuery || status !== "ALL"
              ? "Try switching status tabs or clearing your search filter."
              : "Applications submitted through the web portal or Discord will appear here."}
          </p>
        </div>
      ) : (
        <div className={`dossier-card overflow-hidden transition-opacity ${refreshing ? "opacity-75" : ""}`}>
          {/* Desktop Table */}
          <div className="hidden overflow-x-auto lg:block">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[#232732] bg-[#14171f] font-mono text-[11px] uppercase tracking-wider text-[#697282]">
                  <th className="px-5 py-3 font-medium">Character</th>
                  <th className="px-4 py-3 font-medium">Applicant</th>
                  <th className="px-4 py-3 font-medium">Ages (IC / OOC)</th>
                  <th className="px-4 py-3 font-medium">Submitted</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Bot Sync</th>
                  <th className="px-5 py-3 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#232732]">
                {items.map((item) => (
                  <tr
                    key={item.id}
                    className="transition-colors hover:bg-[#171a21]/60"
                  >
                    <td className="px-5 py-3.5">
                      <div className="font-medium text-[#f3f4f6]">
                        {item.character_name || "Unnamed"}
                      </div>
                      <div className="font-mono text-[11px] text-[#697282]">
                        #{shortId(item.id)}
                      </div>
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="text-[#f3f4f6]">@{item.username}</div>
                      <div className="font-mono text-[11px] text-[#697282]">
                        {item.user_id}
                      </div>
                    </td>
                    <td className="px-4 py-3.5 font-mono text-xs text-[#9aa3b2]">
                      {item.character_age ?? "—"} <span className="text-[#4a5263]">/</span>{" "}
                      {item.ooc_age ?? "—"}
                    </td>
                    <td className="px-4 py-3.5 font-mono text-xs text-[#9aa3b2]">
                      <TimestampText iso={item.submitted_at || item.created_at} mode="relative" />
                    </td>
                    <td className="px-4 py-3.5">
                      <StatusBadge status={item.status} />
                    </td>
                    <td className="px-4 py-3.5">
                      <BotSyncBadge
                        status={item.latestJob?.status ?? null}
                        hasError={Boolean(item.latestJob?.last_error)}
                      />
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <Link
                        href={`/staff/applications/${item.id}`}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#232732] bg-[#171a21] px-3 py-1.5 text-xs font-medium text-[#f3f4f6] transition-colors hover:border-[#343b4a] hover:bg-[#20242e]"
                      >
                        <span>Review</span>
                        <ArrowRight className="h-3.5 w-3.5 text-[#9aa3b2]" aria-hidden="true" />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile / Tablet Stacked Cards */}
          <div className="divide-y divide-[#232732] lg:hidden">
            {items.map((item) => (
              <div key={item.id} className="space-y-3 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-[#f3f4f6]">
                      {item.character_name || "Unnamed"}
                    </div>
                    <div className="mt-0.5 text-xs text-[#9aa3b2]">
                      @{item.username}{" "}
                      <span className="font-mono text-[11px] text-[#697282]">
                        · #{shortId(item.id)}
                      </span>
                    </div>
                  </div>
                  <StatusBadge status={item.status} />
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 font-mono text-[11px] text-[#697282]">
                  <span>ID {item.user_id}</span>
                  <span>
                    Ages {item.character_age ?? "—"} / {item.ooc_age ?? "—"}
                  </span>
                  <TimestampText iso={item.submitted_at || item.created_at} mode="relative" />
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <BotSyncBadge
                    status={item.latestJob?.status ?? null}
                    hasError={Boolean(item.latestJob?.last_error)}
                  />
                  <Link
                    href={`/staff/applications/${item.id}`}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#232732] bg-[#171a21] px-3 py-1.5 text-xs font-medium text-[#f3f4f6] transition-colors hover:border-[#343b4a]"
                  >
                    <span>Review</span>
                    <ArrowRight className="h-3.5 w-3.5 text-[#9aa3b2]" aria-hidden="true" />
                  </Link>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Pagination */}
      {data && totalPages > 1 ? (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-[#232732] bg-[#111318] px-4 py-3">
          <p className="font-mono text-xs text-[#697282]">
            Page <span className="text-[#f3f4f6]">{data.page}</span> of{" "}
            <span className="text-[#f3f4f6]">{totalPages}</span>
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page <= 1 || refreshing}
              className="inline-flex items-center gap-1 rounded-lg border border-[#232732] bg-[#171a21] px-3 py-1.5 text-xs font-medium text-[#9aa3b2] transition-colors hover:border-[#343b4a] hover:text-[#f3f4f6] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              <span>Previous</span>
            </button>
            <button
              type="button"
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={!data.hasMore || refreshing}
              className="inline-flex items-center gap-1 rounded-lg border border-[#232732] bg-[#171a21] px-3 py-1.5 text-xs font-medium text-[#9aa3b2] transition-colors hover:border-[#343b4a] hover:text-[#f3f4f6] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <span>Next</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function CountCard({
  label,
  value,
  accent,
  className = "",
}: {
  label: string;
  value: number | undefined;
  accent: "amber" | "emerald" | "crimson" | "deepRed" | "slate";
  className?: string;
}) {
  const dotColor = {
    amber: "bg-[#d99a2b]",
    emerald: "bg-[#34a874]",
    crimson: "bg-[#d94f56]",
    deepRed: "bg-[#b43b40]",
    slate: "bg-[#788296]",
  }[accent];

  return (
    <div className={`dossier-card px-4 py-3.5 ${className}`}>
      <div className="flex items-center gap-2 text-xs text-[#9aa3b2]">
        <span className={`h-1.5 w-1.5 rounded-full ${dotColor}`} aria-hidden="true" />
        <span>{label}</span>
      </div>
      <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-[#f3f4f6]">
        {value !== undefined ? value : "—"}
      </div>
    </div>
  );
}
