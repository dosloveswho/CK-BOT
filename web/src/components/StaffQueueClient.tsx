"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { CopyIdButton } from "./CopyIdButton";
import { InlineAlert } from "./InlineAlert";
import { SkeletonList } from "./SkeletonList";
import { StaffAuthGate } from "./StaffAuthGate";
import { StaffTabs } from "./StaffTabs";
import { StatusBadge } from "./StatusBadge";
import { TimestampText } from "./TimestampText";
import { useToast } from "./ToastProvider";

interface StaffQueueClientProps {
  initialUser: SessionUser | null;
}

type QueueSort = "newest" | "oldest";

const PAGE_SIZE = 20;

function filterLabel(filter: ApplicationStatusFilter): string {
  return filter === "ALL" ? "All" : formatStatusLabel(filter);
}

function shortId(id: string): string {
  return id.slice(0, 8).toUpperCase();
}

function parseInitialStatus(raw: string | null): ApplicationStatusFilter {
  const upper = (raw ?? "").toUpperCase();
  return STAFF_STATUS_FILTERS.includes(upper as ApplicationStatusFilter)
    ? (upper as ApplicationStatusFilter)
    : "ALL";
}

function parseInitialPage(raw: string | null): number {
  const num = Number(raw);
  return Number.isInteger(num) && num >= 1 ? num : 1;
}

function parseInitialSort(raw: string | null): QueueSort {
  return raw === "oldest" ? "oldest" : "newest";
}

export function StaffQueueClient({ initialUser }: StaffQueueClientProps) {
  const { showToast } = useToast();
  const [user, setUser] = useState<SessionUser | null>(initialUser);
  const [urlHydrated, setUrlHydrated] = useState(false);

  const [status, setStatus] = useState<ApplicationStatusFilter>("ALL");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<QueueSort>("newest");

  const [data, setData] = useState<StaffApplicationsListResponse | null>(null);
  const [metrics, setMetrics] = useState<StaffMetricsResponse | null>(null);
  const [loading, setLoading] = useState(Boolean(initialUser));
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forbiddenMessage, setForbiddenMessage] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);

  // Hydrate initial filters from URL search params without requiring Suspense.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const nextStatus = parseInitialStatus(params.get("status"));
    const nextQ = (params.get("q") ?? "").trim();
    const nextPage = parseInitialPage(params.get("page"));
    const nextSort = parseInitialSort(params.get("sort"));
    setStatus(nextStatus);
    setSearchInput(nextQ);
    setDebouncedQuery(nextQ);
    setPage(nextPage);
    setSort(nextSort);
    setUrlHydrated(true);
  }, []);

  // Persist active queue filters to URL params for Back/reload continuity.
  useEffect(() => {
    if (!urlHydrated) return;
    const params = new URLSearchParams();
    if (status !== "ALL") params.set("status", status);
    if (debouncedQuery) params.set("q", debouncedQuery);
    if (page > 1) params.set("page", String(page));
    if (sort !== "newest") params.set("sort", sort);
    const qs = params.toString();
    const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ""}`;
    window.history.replaceState(null, "", nextUrl);
  }, [urlHydrated, status, debouncedQuery, page, sort]);

  // Debounce free-text search input.
  useEffect(() => {
    if (!urlHydrated) return;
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
  }, [searchInput, urlHydrated]);

  // `/` keyboard shortcut focuses the search box when not typing in an input.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable) {
        return;
      }
      event.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const fetchQueue = useCallback(
    async (options?: { silent?: boolean; notify?: boolean }) => {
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
        sort,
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
          const msg = payload?.error || "Failed to load staff review queue.";
          setError(msg);
          if (options?.notify) showToast(msg, "error");
          return;
        }

        const payload = (await res.json()) as StaffApplicationsListResponse;
        setData(payload);
        if (options?.notify) {
          showToast("Review queue refreshed.", "info");
        }
      } catch {
        const msg = "Network error while loading the staff review queue.";
        setError(msg);
        if (options?.notify) showToast(msg, "error");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [user, status, debouncedQuery, page, sort, showToast],
  );

  // Load queue whenever user or filters change (after URL hydration).
  useEffect(() => {
    if (user && urlHydrated) {
      void fetchQueue({ silent: Boolean(data) });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, urlHydrated, status, debouncedQuery, page, sort]);

  // Metrics fetch — placed above all conditional returns (Rules of Hooks fix).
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

  const displayedItems = useMemo(() => {
    const raw = data?.items ?? [];
    if (sort === "newest") return raw;
    return [...raw].sort(
      (a, b) =>
        Date.parse(a.submitted_at || a.created_at) - Date.parse(b.submitted_at || b.created_at),
    );
  }, [data?.items, sort]);

  const hasFilters = status !== "ALL" || debouncedQuery.length > 0 || sort !== "newest";

  const clearFilters = () => {
    setStatus("ALL");
    setSearchInput("");
    setDebouncedQuery("");
    setSort("newest");
    setPage(1);
  };

  if (!user) {
    return <StaffAuthGate mode="signin" nextPath="/staff" />;
  }

  if (forbiddenMessage) {
    return <StaffAuthGate mode="forbidden" nextPath="/staff" message={forbiddenMessage} />;
  }

  const counts = data?.counts;
  const totalPages = Math.max(1, data?.totalPages ?? 1);
  const startIndex = data && data.total > 0 ? (data.page - 1) * data.pageSize + 1 : 0;
  const endIndex = data && data.total > 0 ? Math.min(data.total, data.page * data.pageSize) : 0;

  return (
    <div className="space-y-4 sm:space-y-6">
      <header>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[#858e9e]">
              Administration · Live Queue
            </p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[#f3f4f6] sm:text-3xl">
              Staff Review Queue
            </h1>
          </div>

          <div className="flex items-center gap-2 sm:shrink-0">
            <a
              href="/api/staff/export"
              title="Exports up to 2,000 most recent applications across all statuses (ignores current filters)"
              className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-lg border border-[#232732] bg-[#111318] px-3.5 py-2 text-xs font-medium text-[#9aa3b2] transition-colors hover:border-[#343b4a] hover:text-[#f3f4f6] sm:min-h-[36px] sm:flex-none"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Export CSV</span>
            </a>
            <button
              type="button"
              onClick={() => void fetchQueue({ silent: true, notify: true })}
              disabled={refreshing || loading}
              className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-lg border border-[#232732] bg-[#111318] px-3.5 py-2 text-xs font-medium text-[#9aa3b2] transition-colors hover:border-[#343b4a] hover:text-[#f3f4f6] disabled:opacity-50 sm:min-h-[36px] sm:flex-none"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} aria-hidden="true" />
              <span>Refresh</span>
            </button>
          </div>
        </div>
        <StaffTabs active="applications" />
      </header>

      {/* Clickable Summary Count Cards */}
      <section aria-label="Queue totals" className="grid grid-cols-3 gap-2 sm:grid-cols-5 sm:gap-3">
        <CountCard
          label="Pending"
          value={counts?.PENDING}
          accent="amber"
          active={status === "PENDING"}
          onClick={() => {
            setStatus("PENDING");
            setPage(1);
          }}
        />
        <CountCard
          label="Approved"
          value={counts?.APPROVED}
          accent="emerald"
          active={status === "APPROVED"}
          onClick={() => {
            setStatus("APPROVED");
            setPage(1);
          }}
        />
        <CountCard
          label="Rejected"
          value={counts?.REJECTED}
          accent="crimson"
          active={status === "REJECTED"}
          onClick={() => {
            setStatus("REJECTED");
            setPage(1);
          }}
        />
        <CountCard
          label="CK"
          value={counts?.CK}
          accent="deepRed"
          active={status === "CK"}
          onClick={() => {
            setStatus("CK");
            setPage(1);
          }}
        />
        <CountCard
          label="Total"
          value={counts?.ALL}
          accent="slate"
          active={status === "ALL"}
          onClick={() => {
            setStatus("ALL");
            setPage(1);
          }}
          className="col-span-2 sm:col-span-1"
        />
      </section>

      {metrics ? (
        <section
          aria-label="Review metrics"
          className="dossier-card grid grid-cols-2 divide-y divide-[#232732] sm:grid-cols-3 sm:divide-x sm:divide-y-0"
        >
          <div className="px-3.5 py-2.5 sm:px-4 sm:py-3">
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#858e9e]">
              Avg Review
            </p>
            <p className="mt-0.5 font-mono text-base font-semibold tabular-nums text-[#f3f4f6]">
              {metrics.avgReviewHours !== null ? `${metrics.avgReviewHours}h` : "—"}
            </p>
          </div>
          <div className="border-l border-[#232732] px-3.5 py-2.5 sm:border-l-0 sm:px-4 sm:py-3">
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#858e9e]">
              Role Swaps
            </p>
            <p className="mt-0.5 font-mono text-base font-semibold tabular-nums text-[#f3f4f6]">
              {metrics.promotionsCount}
            </p>
          </div>
          <div className="col-span-2 flex items-center justify-between gap-2 px-3.5 py-2.5 sm:col-span-1 sm:block sm:px-4 sm:py-3">
            <p className="shrink-0 font-mono text-[10px] uppercase tracking-wider text-[#858e9e]">
              Top Reviewer
            </p>
            <p className="truncate text-xs font-semibold text-[#f3f4f6] sm:mt-0.5 sm:text-sm">
              {metrics.topReviewers[0]
                ? `@${metrics.topReviewers[0].username} (${metrics.topReviewers[0].count})`
                : "—"}
            </p>
          </div>
        </section>
      ) : null}

      {/* Filter Tabs + Search + Sort */}
      <section className="dossier-card space-y-4 p-4 sm:p-5">
        <div
          className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto sm:flex-wrap sm:overflow-visible"
          role="tablist"
          aria-label="Filter by status"
        >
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
                className={`inline-flex min-h-[40px] shrink-0 items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors sm:min-h-0 ${
                  active
                    ? "border-[#343b4a] bg-[#1c2029] text-[#f3f4f6]"
                    : "border-transparent bg-transparent text-[#9aa3b2] hover:bg-[#171a21] hover:text-[#f3f4f6]"
                }`}
              >
                <span>{filterLabel(filter)}</span>
                <span
                  className={`rounded px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${
                    active ? "bg-[#232732] text-[#f3f4f6]" : "bg-[#171a21] text-[#858e9e]"
                  }`}
                >
                  {count !== undefined ? count : "–"}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-1 flex-col gap-2.5 sm:flex-row sm:items-center">
            <div className="relative w-full sm:max-w-sm">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#858e9e]"
                aria-hidden="true"
              />
              <input
                ref={searchInputRef}
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search character, @user, ID… (press /)"
                aria-label="Search applications"
                className="dossier-input min-h-[44px] pl-9 pr-9 sm:min-h-0"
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

            <select
              aria-label="Sort applications"
              value={sort}
              onChange={(e) => {
                setSort(e.target.value === "oldest" ? "oldest" : "newest");
                setPage(1);
              }}
              className="dossier-input min-h-[44px] w-full text-xs sm:min-h-0 sm:w-auto"
            >
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first (FIFO)</option>
            </select>
          </div>

          {data ? (
            <p className="font-mono text-xs text-[#858e9e]">
              {data.total === 0
                ? "0 results"
                : `Showing ${startIndex}–${endIndex} of ${data.total}`}
            </p>
          ) : null}
        </div>
      </section>

      {error ? (
        <InlineAlert variant="error">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="inline-flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </span>
            <button
              type="button"
              onClick={() => void fetchQueue()}
              className="shrink-0 rounded border border-[#d94f56]/40 px-2.5 py-1 text-xs font-medium text-[#f3f4f6] hover:bg-[#d94f56]/20"
            >
              Retry
            </button>
          </div>
        </InlineAlert>
      ) : null}

      {/* Table (Desktop) / Stacked Cards (Mobile) */}
      {loading ? (
        <div className="dossier-card p-5">
          <SkeletonList rows={5} />
        </div>
      ) : displayedItems.length === 0 ? (
        <div className="dossier-card flex flex-col items-center justify-center px-6 py-16 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#232732] bg-[#171a21] text-[#858e9e]">
            <Inbox className="h-5 w-5" aria-hidden="true" />
          </div>
          <h2 className="mt-4 text-base font-semibold text-[#f3f4f6]">No matching dossiers</h2>
          <p className="mt-1 max-w-sm text-sm text-[#9aa3b2]">
            {hasFilters
              ? "Try switching status tabs or clearing your active search and sort filters."
              : "Applications submitted through the web portal or Discord will appear here."}
          </p>
          {hasFilters ? (
            <button
              type="button"
              onClick={clearFilters}
              className="mt-5 inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#343b4a] bg-[#f3f4f6] px-4 py-2 text-xs font-semibold text-[#0a0b0e] hover:bg-[#e5e7eb] sm:min-h-0"
            >
              <X className="h-3.5 w-3.5" />
              <span>Clear Filters</span>
            </button>
          ) : null}
        </div>
      ) : (
        <div className={`dossier-card overflow-hidden transition-opacity ${refreshing ? "opacity-75" : ""}`}>
          {/* Desktop Table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[#232732] bg-[#14171f] font-mono text-[11px] uppercase tracking-wider text-[#858e9e]">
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
                {displayedItems.map((item) => (
                  <tr
                    key={item.id}
                    className="transition-colors hover:bg-[#171a21]/60"
                  >
                    <td className="px-5 py-3.5">
                      <div className="font-medium text-[#f3f4f6]">
                        {item.character_name || "Unnamed"}
                      </div>
                      <div className="font-mono text-[11px] text-[#858e9e]">
                        #{shortId(item.id)}
                      </div>
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="text-[#f3f4f6]">@{item.username}</div>
                      <CopyIdButton
                        value={item.user_id}
                        label="Discord User ID"
                        className="mt-0.5 text-[11px]"
                      />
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

          {/* Mobile Stacked Cards */}
          <div className="divide-y divide-[#232732] md:hidden">
            {displayedItems.map((item) => (
              <div key={item.id} className="space-y-3 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-[#f3f4f6]">
                      {item.character_name || "Unnamed"}
                    </div>
                    <div className="mt-0.5 text-xs text-[#9aa3b2]">
                      @{item.username}{" "}
                      <span className="font-mono text-[11px] text-[#858e9e]">
                        · #{shortId(item.id)}
                      </span>
                    </div>
                  </div>
                  <StatusBadge status={item.status} />
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 font-mono text-[11px] text-[#858e9e]">
                  <CopyIdButton value={item.user_id} label="Discord User ID" />
                  <span>
                    Ages {item.character_age ?? "—"} / {item.ooc_age ?? "—"}
                  </span>
                  <TimestampText iso={item.submitted_at || item.created_at} mode="relative" />
                </div>

                <BotSyncBadge
                  status={item.latestJob?.status ?? null}
                  hasError={Boolean(item.latestJob?.last_error)}
                />

                <Link
                  href={`/staff/applications/${item.id}`}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-[#343b4a] bg-[#f3f4f6] px-4 py-2 text-sm font-semibold text-[#0a0b0e] transition-colors hover:bg-[#e5e7eb]"
                >
                  <span>Review Dossier</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Pagination */}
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
              className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-[#232732] bg-[#171a21] px-3 py-1.5 text-xs font-medium text-[#9aa3b2] transition-colors hover:border-[#343b4a] hover:text-[#f3f4f6] disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-0"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              <span>Previous</span>
            </button>
            <button
              type="button"
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={!data.hasMore || refreshing}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-[#232732] bg-[#171a21] px-3 py-1.5 text-xs font-medium text-[#9aa3b2] transition-colors hover:border-[#343b4a] hover:text-[#f3f4f6] disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-0"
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
  active,
  onClick,
  className = "",
}: {
  label: string;
  value: number | undefined;
  accent: "amber" | "emerald" | "crimson" | "deepRed" | "slate";
  active: boolean;
  onClick: () => void;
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
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`dossier-card min-h-[60px] w-full px-3 py-2.5 text-left transition-colors hover:border-[#343b4a] hover:bg-[#151821] sm:min-h-[76px] sm:px-4 sm:py-3.5 ${
        active ? "border-[#f3f4f6]/45 bg-[#171a21]" : ""
      } ${className}`}
    >
      <div className="flex items-center gap-1.5 text-[11px] text-[#9aa3b2] sm:gap-2 sm:text-xs">
        <span className={`h-1.5 w-1.5 rounded-full ${dotColor}`} aria-hidden="true" />
        <span className="truncate">{label}</span>
      </div>
      <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#f3f4f6] sm:mt-1.5 sm:text-2xl">
        {value !== undefined ? value : "—"}
      </div>
    </button>
  );
}
