"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Download,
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
    window.history.replaceState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}`);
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
          const msg = payload?.error || "Failed to load applications.";
          setError(msg);
          if (options?.notify) showToast(msg, "error");
          return;
        }

        const payload = (await res.json()) as StaffApplicationsListResponse;
        setData(payload);
        if (options?.notify) {
          showToast("Applications refreshed.", "info");
        }
      } catch {
        const msg = "Network error while loading applications.";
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

  // Metrics fetch — strictly above all conditional returns (Rules of Hooks).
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
    <div className="space-y-6">
      <header>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <h1 className="font-display text-3xl font-bold tracking-tight text-[#ece8df] sm:text-4xl">
            Applications
          </h1>

          <div className="flex items-center gap-2 sm:shrink-0">
            <a
              href="/api/staff/export"
              title="Exports up to 2,000 most recent applications across all statuses (ignores current filters)"
              className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-[2px] border border-[#2c2b28] bg-[#181816] px-3.5 py-2 text-xs font-medium text-[#b4afa3] transition-colors hover:border-[#45433e] hover:text-[#ece8df] sm:min-h-[36px] sm:flex-none"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Export CSV</span>
            </a>
            <button
              type="button"
              onClick={() => void fetchQueue({ silent: true, notify: true })}
              disabled={refreshing || loading}
              className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-[2px] border border-[#2c2b28] bg-[#181816] px-3.5 py-2 text-xs font-medium text-[#b4afa3] transition-colors hover:border-[#45433e] hover:text-[#ece8df] disabled:opacity-50 sm:min-h-[36px] sm:flex-none"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} aria-hidden="true" />
              <span>Refresh</span>
            </button>
          </div>
        </div>
        <StaffTabs active="applications" />
      </header>

      {/* Single Hairline-Divided Status Ledger Strip */}
      <section
        aria-label="Queue totals"
        className="grid grid-cols-3 divide-x divide-[#2c2b28] border-t border-b border-[#2c2b28] sm:grid-cols-5"
      >
        <CountStat
          label="Pending"
          value={counts?.PENDING}
          tone="brass"
          active={status === "PENDING"}
          onClick={() => {
            setStatus("PENDING");
            setPage(1);
          }}
        />
        <CountStat
          label="Approved"
          value={counts?.APPROVED}
          tone="olive"
          active={status === "APPROVED"}
          onClick={() => {
            setStatus("APPROVED");
            setPage(1);
          }}
        />
        <CountStat
          label="Rejected"
          value={counts?.REJECTED}
          tone="brick"
          active={status === "REJECTED"}
          onClick={() => {
            setStatus("REJECTED");
            setPage(1);
          }}
        />
        <CountStat
          label="CK"
          value={counts?.CK}
          tone="brick"
          active={status === "CK"}
          onClick={() => {
            setStatus("CK");
            setPage(1);
          }}
          className="border-t border-[#2c2b28] sm:border-t-0"
        />
        <CountStat
          label="All"
          value={counts?.ALL}
          tone="bone"
          active={status === "ALL"}
          onClick={() => {
            setStatus("ALL");
            setPage(1);
          }}
          className="col-span-2 border-t border-[#2c2b28] sm:col-span-1 sm:border-t-0"
        />
      </section>

      {/* Compact 3-Stat Line */}
      {metrics ? (
        <div className="flex flex-wrap items-center gap-x-8 gap-y-2 text-xs text-[#b4afa3]">
          <div>
            <span className="text-[#8f8a7f]">Avg review </span>
            <span className="font-mono text-[#ece8df]">
              {metrics.avgReviewHours !== null ? `${metrics.avgReviewHours}h` : "—"}
            </span>
          </div>
          <div>
            <span className="text-[#8f8a7f]">Role swaps </span>
            <span className="font-mono text-[#ece8df]">{metrics.promotionsCount}</span>
          </div>
          <div className="truncate">
            <span className="text-[#8f8a7f]">Top reviewer </span>
            <span className="font-medium text-[#ece8df]">
              {metrics.topReviewers[0]
                ? `@${metrics.topReviewers[0].username} (${metrics.topReviewers[0].count})`
                : "—"}
            </span>
          </div>
        </div>
      ) : null}

      {/* Flat Underline Status Filter Tabs + Search + Sort */}
      <div className="space-y-4">
        <div
          className="no-scrollbar flex flex-nowrap items-center gap-5 overflow-x-auto border-b border-[#2c2b28]"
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
                className={`inline-flex min-h-[42px] shrink-0 items-center gap-1.5 border-b-2 px-0.5 text-xs font-medium transition-colors sm:min-h-[38px] ${
                  active
                    ? "border-[#ece8df] text-[#ece8df]"
                    : "border-transparent text-[#8f8a7f] hover:text-[#ece8df]"
                }`}
              >
                <span>{filterLabel(filter)}</span>
                <span className="font-mono text-[11px] tabular-nums text-[#8f8a7f]">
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
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8f8a7f]"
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
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#8f8a7f] hover:text-[#ece8df]"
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
            <p className="font-mono text-xs text-[#8f8a7f]">
              {data.total === 0
                ? "0 results"
                : `${startIndex}–${endIndex} of ${data.total}`}
            </p>
          ) : null}
        </div>
      </div>

      {error ? (
        <InlineAlert variant="error">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => void fetchQueue()}
              className="shrink-0 rounded-[2px] border border-[#9e3535]/60 px-2.5 py-1 text-xs font-medium text-[#ece8df] hover:bg-[#9e3535]/20"
            >
              Retry
            </button>
          </div>
        </InlineAlert>
      ) : null}

      {/* Table (Desktop) / Flat Hairline Rows (Mobile) */}
      {loading ? (
        <SkeletonList rows={5} />
      ) : displayedItems.length === 0 ? (
        <div className="border-t border-b border-[#2c2b28] py-14 text-center">
          <h2 className="font-display text-xl font-bold text-[#ece8df]">No matching applications</h2>
          <p className="mx-auto mt-1 max-w-sm text-sm text-[#b4afa3]">
            {hasFilters
              ? "Switch status tabs or clear your search and sort filters."
              : "Submitted applications appear here."}
          </p>
          {hasFilters ? (
            <button
              type="button"
              onClick={clearFilters}
              className="dossier-btn-primary mt-5 inline-flex min-h-[44px] items-center gap-1.5 px-4 py-2 text-xs font-semibold sm:min-h-[36px]"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Clear Filters</span>
            </button>
          ) : null}
        </div>
      ) : (
        <div className={`transition-opacity ${refreshing ? "opacity-75" : ""}`}>
          {/* Desktop Ruled Table */}
          <div className="hidden overflow-x-auto border-t border-b border-[#2c2b28] md:block">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[#2c2b28] text-xs font-medium text-[#8f8a7f]">
                  <th className="py-3 pr-4 font-medium">Character</th>
                  <th className="px-4 py-3 font-medium">Applicant</th>
                  <th className="px-4 py-3 font-medium">IC / OOC</th>
                  <th className="px-4 py-3 font-medium">Submitted</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Sync</th>
                  <th className="py-3 pl-4 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2c2b28]">
                {displayedItems.map((item) => (
                  <tr key={item.id} className="transition-colors hover:bg-[#1e1e1b]">
                    <td className="py-3.5 pr-4">
                      <div className="font-medium text-[#ece8df]">
                        {item.character_name || "Unnamed"}
                      </div>
                      <div className="font-mono text-[11px] text-[#8f8a7f]">
                        #{shortId(item.id)}
                      </div>
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="text-[#ece8df]">@{item.username}</div>
                      <CopyIdButton
                        value={item.user_id}
                        label="Discord User ID"
                        className="mt-0.5 text-[11px]"
                      />
                    </td>
                    <td className="px-4 py-3.5 font-mono text-xs text-[#b4afa3]">
                      {item.character_age ?? "—"} / {item.ooc_age ?? "—"}
                    </td>
                    <td className="px-4 py-3.5 font-mono text-xs text-[#b4afa3]">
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
                    <td className="py-3.5 pl-4 text-right">
                      <Link
                        href={`/staff/applications/${item.id}`}
                        className="inline-flex items-center gap-1 rounded-[2px] border border-[#2c2b28] bg-[#181816] px-3 py-1.5 text-xs font-medium text-[#ece8df] transition-colors hover:border-[#45433e]"
                      >
                        <span>Review</span>
                        <ArrowRight className="h-3.5 w-3.5 text-[#8f8a7f]" aria-hidden="true" />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile Flat Hairline Rows */}
          <div className="divide-y divide-[#2c2b28] border-t border-b border-[#2c2b28] md:hidden">
            {displayedItems.map((item) => (
              <div key={item.id} className="space-y-2.5 py-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-[#ece8df]">
                      {item.character_name || "Unnamed"}
                    </div>
                    <div className="mt-0.5 text-xs text-[#b4afa3]">
                      @{item.username}{" "}
                      <span className="font-mono text-[11px] text-[#8f8a7f]">
                        · #{shortId(item.id)}
                      </span>
                    </div>
                  </div>
                  <StatusBadge status={item.status} />
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-[#8f8a7f]">
                  <CopyIdButton value={item.user_id} label="Discord User ID" />
                  <span>
                    {item.character_age ?? "—"} / {item.ooc_age ?? "—"}
                  </span>
                  <TimestampText iso={item.submitted_at || item.created_at} mode="relative" />
                </div>

                <div className="pt-0.5">
                  <BotSyncBadge
                    status={item.latestJob?.status ?? null}
                    hasError={Boolean(item.latestJob?.last_error)}
                  />
                </div>

                <Link
                  href={`/staff/applications/${item.id}`}
                  className="dossier-btn-primary inline-flex min-h-[44px] w-full items-center justify-center gap-2 px-4 py-2 text-sm font-semibold"
                >
                  <span>Review</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Pagination */}
      {data && totalPages > 1 ? (
        <div className="flex items-center justify-between gap-3 border-t border-[#2c2b28] pt-4">
          <p className="font-mono text-xs text-[#8f8a7f]">
            Page <span className="text-[#ece8df]">{data.page}</span> of{" "}
            <span className="text-[#ece8df]">{totalPages}</span>
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page <= 1 || refreshing}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-[2px] border border-[#2c2b28] bg-[#181816] px-3 py-1.5 text-xs font-medium text-[#b4afa3] transition-colors hover:border-[#45433e] hover:text-[#ece8df] disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-[36px]"
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Previous</span>
            </button>
            <button
              type="button"
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={!data.hasMore || refreshing}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-[2px] border border-[#2c2b28] bg-[#181816] px-3 py-1.5 text-xs font-medium text-[#b4afa3] transition-colors hover:border-[#45433e] hover:text-[#ece8df] disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-[36px]"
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

function CountStat({
  label,
  value,
  tone,
  active,
  onClick,
  className = "",
}: {
  label: string;
  value: number | undefined;
  tone: "brass" | "olive" | "brick" | "bone";
  active: boolean;
  onClick: () => void;
  className?: string;
}) {
  const numColor = {
    brass: "text-[#d1b470]",
    olive: "text-[#a8b482]",
    brick: "text-[#d46a6a]",
    bone: "text-[#ece8df]",
  }[tone];

  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`min-h-[68px] px-3.5 py-3 text-left transition-colors hover:bg-[#181816] ${
        active ? "bg-[#181816] shadow-[inset_0_-2px_0_0_#ece8df]" : ""
      } ${className}`}
    >
      <div className="text-[11px] font-medium text-[#8f8a7f]">{label}</div>
      <div className={`mt-1 font-mono text-2xl font-medium tabular-nums ${numColor}`}>
        {value !== undefined ? value : "—"}
      </div>
    </button>
  );
}
