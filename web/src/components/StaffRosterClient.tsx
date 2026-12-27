"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import {
  ArrowUpDown,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Download,
  Loader2,
  RefreshCw,
  Search,
  UserX,
  X,
  Zap,
} from "lucide-react";
import { roleColorToHex } from "@/lib/formatting";
import type {
  ApiErrorResponse,
  DivisionConfig,
  GuildRoleCacheRow,
  RosterMemberItem,
  SessionUser,
} from "@/lib/types";
import { BotSyncBadge } from "./BotSyncBadge";
import { ConfirmReasonModal } from "./ConfirmReasonModal";
import { CopyIdButton } from "./CopyIdButton";
import { InlineAlert } from "./InlineAlert";
import { SkeletonList } from "./SkeletonList";
import { StaffAuthGate } from "./StaffAuthGate";
import { StaffTabs } from "./StaffTabs";
import { TimestampText } from "./TimestampText";
import { useToast } from "./ToastProvider";
import { UserAvatar } from "./UserAvatar";

const BulkRoleUpdatePanel = dynamic(
  () => import("./BulkRoleUpdatePanel").then((m) => m.BulkRoleUpdatePanel),
  { ssr: false },
);

const MemberDisciplineModal = dynamic(
  () => import("./MemberDisciplineModal").then((m) => m.MemberDisciplineModal),
  { ssr: false },
);

type RosterSort = "rank" | "name" | "joined" | "strikes";

function formatCountLabel(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function StaffRosterClient({ initialUser }: { initialUser: SessionUser | null }) {
  const { showToast } = useToast();
  const [user, setUser] = useState<SessionUser | null>(initialUser);
  const [urlHydrated, setUrlHydrated] = useState(false);

  const [members, setMembers] = useState<RosterMemberItem[]>([]);
  const [roles, setRoles] = useState<GuildRoleCacheRow[]>([]);
  const [displayRoles, setDisplayRoles] = useState<GuildRoleCacheRow[]>([]);
  const [divisions, setDivisions] = useState<DivisionConfig[]>([]);
  const [loading, setLoading] = useState(Boolean(initialUser));
  const [refreshing, setRefreshing] = useState(false);
  const [syncingDiscord, setSyncingDiscord] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState<string | null>(null);

  const [roleFilter, setRoleFilter] = useState<string>("ALL");
  const [divisionFilter, setDivisionFilter] = useState<string>("ALL");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<RosterSort>("rank");

  const [selectedRoleByUser, setSelectedRoleByUser] = useState<Record<string, string>>({});
  const [reasonByUser, setReasonByUser] = useState<Record<string, string>>({});
  const [busyByUser, setBusyByUser] = useState<Record<string, boolean>>({});
  const [divisionBusyByUser, setDivisionBusyByUser] = useState<Record<string, boolean>>({});
  const [expandedUserIds, setExpandedUserIds] = useState<Record<string, boolean>>({});

  const [ckTarget, setCkTarget] = useState<RosterMemberItem | null>(null);
  const [ckError, setCkError] = useState<string | null>(null);
  const [ckSubmitting, setCkSubmitting] = useState(false);
  const [disciplineTarget, setDisciplineTarget] = useState<RosterMemberItem | null>(null);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Hydrate filters from URL search params.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setRoleFilter(params.get("role") || "ALL");
    setDivisionFilter(params.get("division") || "ALL");
    setSearch(params.get("q") || "");
    const rawSort = params.get("sort");
    if (rawSort === "name" || rawSort === "joined" || rawSort === "strikes") {
      setSort(rawSort);
    }
    setUrlHydrated(true);
  }, []);

  // Persist filters back to URL.
  useEffect(() => {
    if (!urlHydrated) return;
    const params = new URLSearchParams();
    if (roleFilter !== "ALL") params.set("role", roleFilter);
    if (divisionFilter !== "ALL") params.set("division", divisionFilter);
    if (search.trim()) params.set("q", search.trim());
    if (sort !== "rank") params.set("sort", sort);
    const qs = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}`);
  }, [urlHydrated, roleFilter, divisionFilter, search, sort]);

  const loadRoster = useCallback(
    async (silent = false, notify = false) => {
      if (!user) return;
      if (silent) setRefreshing(true);
      else setLoading(true);
      setError(null);
      setForbidden(null);
      try {
        const res = await fetch("/api/staff/roster", { cache: "no-store", credentials: "same-origin" });
        if (!mountedRef.current) return;
        if (res.status === 401) {
          setUser(null);
          return;
        }
        if (res.status === 403) {
          const payload = (await res.json().catch(() => null)) as ApiErrorResponse | null;
          setForbidden(payload?.error || "Staff role required.");
          return;
        }
        if (!res.ok) {
          const payload = (await res.json().catch(() => null)) as ApiErrorResponse | null;
          const msg = payload?.error || "Failed to load faction roster.";
          setError(msg);
          if (notify) showToast(msg, "error");
          return;
        }
        const json = (await res.json()) as {
          members: RosterMemberItem[];
          allowlistedRoles: GuildRoleCacheRow[];
          displayRoles?: GuildRoleCacheRow[];
          divisions?: DivisionConfig[];
        };
        setMembers(json.members);
        setRoles(json.allowlistedRoles);
        setDisplayRoles(json.displayRoles ?? json.allowlistedRoles);
        setDivisions(Array.isArray(json.divisions) ? json.divisions : []);
        if (notify) showToast("Roster refreshed.", "info");
      } catch {
        if (mountedRef.current) {
          const msg = "Network error while loading roster.";
          setError(msg);
          if (notify) showToast(msg, "error");
        }
      } finally {
        if (mountedRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [user, showToast],
  );

  useEffect(() => {
    if (user) void loadRoster();
  }, [user, loadRoster]);

  // Pre-index lookup maps and counts once per data change (no O(R * M) on keystrokes).
  const roleColorMap = useMemo(
    () => new Map(displayRoles.map((r) => [r.role_id, roleColorToHex(r.color)])),
    [displayRoles],
  );
  const displayRoleMap = useMemo(
    () => new Map(displayRoles.map((r) => [r.role_id, r])),
    [displayRoles],
  );
  const divisionColorMap = useMemo(
    () => new Map(divisions.map((d) => [d.name, d.color])),
    [divisions],
  );
  const roleCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of members) {
      if (m.highest_role_id) {
        counts.set(m.highest_role_id, (counts.get(m.highest_role_id) ?? 0) + 1);
      }
    }
    return counts;
  }, [members]);
  const { divisionCounts, unassignedCount } = useMemo(() => {
    const counts = new Map<string, number>();
    let none = 0;
    for (const m of members) {
      if (m.division) {
        counts.set(m.division, (counts.get(m.division) ?? 0) + 1);
      } else {
        none += 1;
      }
    }
    return { divisionCounts: counts, unassignedCount: none };
  }, [members]);

  const filteredMembers = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = members.filter((m) => {
      if (roleFilter !== "ALL" && m.highest_role_id !== roleFilter) return false;
      if (divisionFilter === "__NONE__" && m.division) return false;
      if (divisionFilter !== "ALL" && divisionFilter !== "__NONE__" && m.division !== divisionFilter) {
        return false;
      }
      if (!q) return true;
      return (
        (m.characterName ?? "").toLowerCase().includes(q) ||
        (m.global_name ?? "").toLowerCase().includes(q) ||
        (m.nickname ?? "").toLowerCase().includes(q) ||
        (m.division ?? "").toLowerCase().includes(q) ||
        m.username.toLowerCase().includes(q) ||
        m.user_id.includes(q)
      );
    });

    if (sort === "rank") {
      return [...list].sort((a, b) => {
        const posA = a.highest_role_id ? (displayRoleMap.get(a.highest_role_id)?.position ?? -1) : -1;
        const posB = b.highest_role_id ? (displayRoleMap.get(b.highest_role_id)?.position ?? -1) : -1;
        if (posB !== posA) return posB - posA;
        const nameA = a.characterName || a.global_name || a.username;
        const nameB = b.characterName || b.global_name || b.username;
        return nameA.localeCompare(nameB);
      });
    }
    if (sort === "name") {
      return [...list].sort((a, b) => {
        const nameA = a.characterName || a.global_name || a.username;
        const nameB = b.characterName || b.global_name || b.username;
        return nameA.localeCompare(nameB);
      });
    }
    if (sort === "joined") {
      return [...list].sort((a, b) => {
        const tsA = a.joined_at ? Date.parse(a.joined_at) : 0;
        const tsB = b.joined_at ? Date.parse(b.joined_at) : 0;
        return tsB - tsA;
      });
    }
    // sort === "strikes"
    return [...list].sort((a, b) => (b.strikeCount ?? 0) - (a.strikeCount ?? 0));
  }, [members, roleFilter, divisionFilter, search, sort, displayRoleMap]);

  const hasFilters = roleFilter !== "ALL" || divisionFilter !== "ALL" || search.trim().length > 0;

  const clearFilters = () => {
    setRoleFilter("ALL");
    setDivisionFilter("ALL");
    setSearch("");
    setSort("rank");
  };

  const handlePromote = async (member: RosterMemberItem) => {
    const newRoleId = selectedRoleByUser[member.user_id];
    if (!newRoleId || busyByUser[member.user_id]) return;
    setBusyByUser((prev) => ({ ...prev, [member.user_id]: true }));
    try {
      const res = await fetch(`/api/staff/roster/${encodeURIComponent(member.user_id)}/promote`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          roleId: newRoleId,
          reason: reasonByUser[member.user_id]?.trim() || null,
        }),
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        showToast(payload?.error || "Could not queue rank change.", "error");
        return;
      }
      setSelectedRoleByUser((prev) => ({ ...prev, [member.user_id]: "" }));
      setReasonByUser((prev) => ({ ...prev, [member.user_id]: "" }));
      showToast(`Rank swap queued for ${member.characterName || member.username}.`, "success");
      await loadRoster(true);
    } catch {
      showToast("Network error while queuing promotion.", "error");
    } finally {
      setBusyByUser((prev) => {
        const next = { ...prev };
        delete next[member.user_id];
        return next;
      });
    }
  };

  const handleConfirmCk = async (reason: string) => {
    if (!ckTarget || ckSubmitting) return;
    setCkSubmitting(true);
    setCkError(null);
    try {
      const res = await fetch(`/api/staff/roster/${encodeURIComponent(ckTarget.user_id)}/ck`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        setCkError(payload?.error || "Failed to queue direct CK.");
        return;
      }
      showToast(`Direct CK queued for ${ckTarget.characterName || ckTarget.username}.`, "success");
      setCkTarget(null);
      await loadRoster(true);
    } catch {
      setCkError("Network error while queuing CK.");
    } finally {
      setCkSubmitting(false);
    }
  };

  // Poll lightweight GET /api/staff/jobs/[jobId] with unmount guard instead of refetching roster 12×.
  const handleForceSync = async () => {
    if (syncingDiscord) return;
    setSyncingDiscord(true);
    try {
      const res = await fetch("/api/staff/roster/sync", {
        method: "POST",
        credentials: "same-origin",
      });
      const payload = (await res.json().catch(() => null)) as
        | { ok?: true; jobId?: string; status?: string; reused?: boolean }
        | ApiErrorResponse
        | null;
      if (!res.ok) {
        showToast(
          (payload as ApiErrorResponse | null)?.error || "Failed to queue Discord sync.",
          "error",
        );
        return;
      }
      const targetJobId = (payload as { jobId?: string }).jobId;
      showToast("Discord sync queued — waiting for bot…", "info");

      if (!targetJobId) {
        await loadRoster(true);
        return;
      }

      let finished = false;
      for (let attempt = 0; attempt < 12; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 2500));
        if (!mountedRef.current) return;
        const jobRes = await fetch(`/api/staff/jobs/${encodeURIComponent(targetJobId)}`, {
          cache: "no-store",
          credentials: "same-origin",
        });
        if (!mountedRef.current) return;
        if (!jobRes.ok) continue;
        const jobJson = (await jobRes.json().catch(() => null)) as {
          job?: { status?: string; last_error?: string | null };
        } | null;
        const jobStatus = jobJson?.job?.status;
        if (jobStatus === "COMPLETED") {
          showToast("Discord roster synced live!", "success");
          await loadRoster(true);
          finished = true;
          break;
        }
        if (jobStatus === "FAILED") {
          showToast(jobJson?.job?.last_error || "Discord roster sync failed on the bot.", "error");
          finished = true;
          break;
        }
      }
      if (!finished && mountedRef.current) {
        showToast("Sync is still running on the bot — hit Refresh in a moment.", "info");
      }
    } catch {
      if (mountedRef.current) showToast("Network error while requesting Discord sync.", "error");
    } finally {
      if (mountedRef.current) setSyncingDiscord(false);
    }
  };

  const exportRosterJson = (list: RosterMemberItem[], suffix: string) => {
    const payload = list.map((m) => ({
      name: m.nickname || m.global_name || m.username,
      role: m.highest_role_name || "",
      ...(m.division ? { division: m.division } : {}),
      reason: "Sync",
    }));
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const stamp = new Date().toISOString().slice(0, 10);
    link.href = url;
    link.download = `faction-roster-${suffix}-${stamp}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showToast(`Exported ${list.length} member(s) to JSON.`, "success");
  };

  const handleSetDivision = async (member: RosterMemberItem, newDivision: string) => {
    if (divisionBusyByUser[member.user_id]) return;
    setDivisionBusyByUser((prev) => ({ ...prev, [member.user_id]: true }));
    try {
      const res = await fetch(`/api/staff/roster/${encodeURIComponent(member.user_id)}/division`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ division: newDivision || null }),
      });
      if (!res.ok) {
        const p = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        showToast(p?.error || "Could not update division.", "error");
        return;
      }
      setMembers((prev) =>
        prev.map((m) => (m.user_id === member.user_id ? { ...m, division: newDivision || null } : m)),
      );
      showToast(
        newDivision
          ? `Assigned ${member.characterName || member.username} to ${newDivision}.`
          : `Cleared division for ${member.characterName || member.username}.`,
        "success",
      );
    } catch {
      showToast("Network error while updating division.", "error");
    } finally {
      setDivisionBusyByUser((prev) => {
        const next = { ...prev };
        delete next[member.user_id];
        return next;
      });
    }
  };

  if (!user) {
    return <StaffAuthGate mode="signin" nextPath="/staff/roster" />;
  }

  if (forbidden) {
    return <StaffAuthGate mode="forbidden" nextPath="/staff/roster" message={forbidden} />;
  }

  return (
    <div className="space-y-4 sm:space-y-6">
      <header>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[#858e9e]">
              Administration · Direct Rank Control
            </p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[#f3f4f6] sm:text-3xl">
              Live Faction Roster
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
            <button
              type="button"
              onClick={() => void handleForceSync()}
              disabled={syncingDiscord || loading}
              className="inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-lg border border-[#343b4a] bg-[#f3f4f6] px-3.5 py-2 text-xs font-semibold text-[#0a0b0e] hover:bg-[#e5e7eb] disabled:opacity-50 sm:min-h-[36px] sm:w-auto"
            >
              {syncingDiscord ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Zap className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{syncingDiscord ? "Syncing…" : "Force Sync Discord"}</span>
            </button>

            {hasFilters ? (
              <button
                type="button"
                onClick={() => exportRosterJson(filteredMembers, "filtered")}
                disabled={filteredMembers.length === 0}
                className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#232732] bg-[#111318] px-3 py-2 text-xs font-medium text-[#9aa3b2] hover:border-[#343b4a] hover:text-[#f3f4f6] disabled:opacity-50 sm:min-h-[36px] sm:flex-none"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Export Filtered ({filteredMembers.length})</span>
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => exportRosterJson(members, "all")}
              disabled={members.length === 0}
              className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#232732] bg-[#111318] px-3 py-2 text-xs font-medium text-[#9aa3b2] hover:border-[#343b4a] hover:text-[#f3f4f6] disabled:opacity-50 sm:min-h-[36px] sm:flex-none"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Export All</span>
            </button>

            <button
              type="button"
              onClick={() => void loadRoster(true, true)}
              disabled={refreshing || loading}
              className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#232732] bg-[#111318] px-3 py-2 text-xs font-medium text-[#9aa3b2] hover:border-[#343b4a] hover:text-[#f3f4f6] disabled:opacity-50 sm:min-h-[36px] sm:flex-none"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} aria-hidden="true" />
              <span>Refresh</span>
            </button>
          </div>
        </div>
        <StaffTabs active="roster" />
      </header>

      <BulkRoleUpdatePanel
        onApplied={async () => {
          await loadRoster(true);
        }}
      />

      {error && members.length > 0 ? <InlineAlert variant="error">{error}</InlineAlert> : null}

      <section className="dossier-card space-y-4 p-4 sm:p-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="no-scrollbar flex flex-nowrap gap-1.5 overflow-x-auto pb-1 lg:flex-wrap lg:overflow-visible lg:pb-0">
            <button
              type="button"
              onClick={() => setRoleFilter("ALL")}
              className={`min-h-[38px] shrink-0 rounded-lg border px-3 py-1.5 text-xs font-medium sm:min-h-0 ${
                roleFilter === "ALL"
                  ? "border-[#f3f4f6]/45 bg-[#1c2029] text-[#f3f4f6]"
                  : "border-transparent text-[#9aa3b2] hover:bg-[#171a21]"
              }`}
            >
              All ({members.length})
            </button>
            {displayRoles.map((r) => {
              const count = roleCounts.get(r.role_id) ?? 0;
              return (
                <button
                  key={r.role_id}
                  type="button"
                  onClick={() => setRoleFilter(r.role_id)}
                  title={
                    !r.allowlisted
                      ? "Read-only role (not in APPROVED_ROLE_IDS)"
                      : undefined
                  }
                  className={`inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium sm:min-h-0 ${
                    roleFilter === r.role_id
                      ? "border-[#f3f4f6]/45 bg-[#1c2029] text-[#f3f4f6]"
                      : "border-transparent text-[#9aa3b2] hover:bg-[#171a21]"
                  }`}
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: roleColorToHex(r.color) }}
                  />
                  <span>{r.name}</span>
                  {!r.allowlisted ? (
                    <span className="font-mono text-[9px] uppercase tracking-wider text-[#858e9e]">
                      Read-only
                    </span>
                  ) : null}
                  <span className="font-mono text-[10px] text-[#858e9e]">{count}</span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative w-full sm:w-60">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#858e9e]"
                aria-hidden="true"
              />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label="Search roster members"
                placeholder="Search name, @user, ID…"
                className="dossier-input min-h-[44px] pl-9 pr-9 text-base sm:min-h-0 sm:text-xs"
              />
              {search ? (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-[#858e9e] hover:text-[#f3f4f6]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>

            <select
              aria-label="Sort roster"
              value={sort}
              onChange={(e) => {
                const v = e.target.value;
                setSort(v === "name" || v === "joined" || v === "strikes" ? v : "rank");
              }}
              className="dossier-input min-h-[44px] w-full text-xs sm:min-h-0 sm:w-auto"
            >
              <option value="rank">Sort: Rank</option>
              <option value="name">Sort: Name</option>
              <option value="joined">Sort: Joined</option>
              <option value="strikes">Sort: Strikes</option>
            </select>
          </div>
        </div>

        {divisions.length > 0 ? (
          <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto border-t border-[#232732]/70 pt-3 sm:flex-wrap sm:overflow-visible">
            <span className="mr-1 shrink-0 font-mono text-[10px] uppercase tracking-wider text-[#858e9e]">
              Division:
            </span>
            <button
              type="button"
              onClick={() => setDivisionFilter("ALL")}
              className={`min-h-[36px] shrink-0 rounded-md border px-2.5 py-1 text-[11px] font-medium sm:min-h-0 ${
                divisionFilter === "ALL"
                  ? "border-[#f3f4f6]/45 bg-[#1c2029] text-[#f3f4f6]"
                  : "border-transparent text-[#9aa3b2] hover:bg-[#171a21]"
              }`}
            >
              All
            </button>
            {divisions.map((d) => {
              const count = divisionCounts.get(d.name) ?? 0;
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => setDivisionFilter(d.name)}
                  className={`inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium sm:min-h-0 ${
                    divisionFilter === d.name
                      ? "border-[#f3f4f6]/45 bg-[#1c2029] text-[#f3f4f6]"
                      : "border-transparent text-[#9aa3b2] hover:bg-[#171a21]"
                  }`}
                >
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: d.color }} />
                  <span>{d.name}</span>
                  <span className="font-mono text-[10px] text-[#858e9e]">{count}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setDivisionFilter("__NONE__")}
              className={`inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium sm:min-h-0 ${
                divisionFilter === "__NONE__"
                  ? "border-[#f3f4f6]/45 bg-[#1c2029] text-[#f3f4f6]"
                  : "border-transparent text-[#9aa3b2] hover:bg-[#171a21]"
              }`}
            >
              <span>Unassigned</span>
              <span className="font-mono text-[10px] text-[#858e9e]">{unassignedCount}</span>
            </button>
          </div>
        ) : null}

        {loading && members.length === 0 ? (
          <SkeletonList rows={6} />
        ) : error && members.length === 0 ? (
          <InlineAlert variant="error">{error}</InlineAlert>
        ) : filteredMembers.length === 0 ? (
          <div className="py-10 text-center">
            <p className="text-sm text-[#9aa3b2]">
              {hasFilters && members.length > 0
                ? "No members match your active search or filters."
                : "No synced members found yet. Click Force Sync Discord to populate the roster cache."}
            </p>
            {hasFilters && members.length > 0 ? (
              <button
                type="button"
                onClick={clearFilters}
                className="mt-4 inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[#343b4a] bg-[#f3f4f6] px-4 py-1.5 text-xs font-semibold text-[#0a0b0e] hover:bg-[#e5e7eb] sm:min-h-0"
              >
                <X className="h-3.5 w-3.5" />
                <span>Clear Filters</span>
              </button>
            ) : null}
          </div>
        ) : (
          <div className="space-y-3">
            {filteredMembers.map((m) => {
              const displayName = m.characterName || m.global_name || m.username;
              const selectedRole = selectedRoleByUser[m.user_id] ?? "";
              const isRowBusy = Boolean(busyByUser[m.user_id]);
              const isDivBusy = Boolean(divisionBusyByUser[m.user_id]);
              const isExpanded = Boolean(expandedUserIds[m.user_id]);
              const isReadOnlyRole = Boolean(
                m.highest_role_id && displayRoleMap.get(m.highest_role_id)?.allowlisted === false,
              );

              return (
                <article
                  key={m.user_id}
                  className="rounded-xl border border-[#232732] bg-[#171a21]/55 p-4"
                >
                  {/* Row 1: Identity & Badges */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <UserAvatar src={m.avatarUrl} alt={displayName} size={38} />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-sm font-semibold text-[#f3f4f6]">
                            {displayName}
                          </span>
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#343b4a] bg-[#111318] px-2 py-0.5 text-[11px] font-medium text-[#f3f4f6]">
                            <span
                              className="h-2 w-2 rounded-full"
                              style={{
                                backgroundColor: m.highest_role_id
                                  ? (roleColorMap.get(m.highest_role_id) ?? "#94a3b8")
                                  : "#94a3b8",
                              }}
                            />
                            <span>{m.highest_role_name || "Unknown Rank"}</span>
                            {isReadOnlyRole ? (
                              <span
                                title="Outside APPROVED_ROLE_IDS — view-only on web portal"
                                className="font-mono text-[9px] uppercase tracking-wider text-[#858e9e]"
                              >
                                Read-only
                              </span>
                            ) : null}
                          </span>
                          {m.division ? (
                            <span
                              className="inline-flex items-center gap-1 rounded-full border bg-[#111318] px-2 py-0.5 font-mono text-[10px] text-[#f3f4f6]"
                              style={{
                                borderColor: `${divisionColorMap.get(m.division) ?? "#858e9e"}66`,
                              }}
                            >
                              <span
                                className="h-1.5 w-1.5 rounded-full"
                                style={{
                                  backgroundColor: divisionColorMap.get(m.division) ?? "#858e9e",
                                }}
                              />
                              <span>{m.division}</span>
                            </span>
                          ) : null}
                          {(m.strikeCount ?? 0) > 0 ? (
                            <button
                              type="button"
                              onClick={() => setDisciplineTarget(m)}
                              className="rounded-full border border-[#d94f56]/40 bg-[#d94f56]/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#e6787d]"
                            >
                              {formatCountLabel(m.strikeCount ?? 0, "Strike", "Strikes")}
                            </button>
                          ) : null}
                          {(m.warningCount ?? 0) > 0 ? (
                            <button
                              type="button"
                              onClick={() => setDisciplineTarget(m)}
                              className="rounded-full border border-[#d99a2b]/40 bg-[#d99a2b]/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#ecc16b]"
                            >
                              {formatCountLabel(m.warningCount ?? 0, "Warn", "Warns")}
                            </button>
                          ) : null}
                          {(m.commendationCount ?? 0) > 0 ? (
                            <button
                              type="button"
                              onClick={() => setDisciplineTarget(m)}
                              className="rounded-full border border-[#34a874]/40 bg-[#34a874]/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#7fd1aa]"
                            >
                              {formatCountLabel(m.commendationCount ?? 0, "Commend", "Commends")}
                            </button>
                          ) : null}
                          <BotSyncBadge
                            status={m.latestJob?.status}
                            hasError={Boolean(m.latestJob?.last_error)}
                          />
                          {m.loa ? (
                            <span className="rounded-full border border-[#d99a2b]/45 bg-[#d99a2b]/10 px-2 py-0.5 font-mono text-[10px] font-medium text-[#e7b455]">
                              LOA until {m.loa.end_date}
                            </span>
                          ) : null}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-[#858e9e]">
                          <span>@{m.username}</span>
                          <CopyIdButton value={m.user_id} label="Discord User ID" />
                          {m.joined_at ? (
                            <span>
                              Joined <TimestampText iso={m.joined_at} mode="datetime" />
                            </span>
                          ) : null}
                          {m.applicationId ? (
                            <Link
                              href={`/staff/applications/${m.applicationId}`}
                              className="text-[#e7b455] hover:underline"
                            >
                              Dossier →
                            </Link>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    {/* Mobile Collapsible Manage Toggle */}
                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      onClick={() =>
                        setExpandedUserIds((prev) => ({ ...prev, [m.user_id]: !prev[m.user_id] }))
                      }
                      className="inline-flex min-h-[40px] shrink-0 items-center gap-1 rounded-lg border border-[#232732] bg-[#111318] px-3 py-1.5 text-xs font-medium text-[#f3f4f6] md:hidden"
                    >
                      <span>Manage</span>
                      {isExpanded ? (
                        <ChevronUp className="h-3.5 w-3.5 text-[#858e9e]" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5 text-[#858e9e]" />
                      )}
                    </button>
                  </div>

                  {/* Row 2: Tidy Action Bar (always visible on md+, collapsible on mobile) */}
                  <div
                    className={`mt-3 border-t border-[#232732]/70 pt-3 ${
                      isExpanded ? "flex" : "hidden md:flex"
                    } flex-col gap-2 md:flex-row md:flex-wrap md:items-center md:justify-between`}
                  >
                    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                      {divisions.length > 0 ? (
                        <select
                          aria-label={`Assign division for ${displayName}`}
                          value={m.division ?? ""}
                          disabled={isDivBusy}
                          onChange={(e) => void handleSetDivision(m, e.target.value)}
                          className="dossier-input min-h-[44px] w-full py-1.5 text-base sm:min-h-0 sm:w-auto sm:min-w-[140px] sm:text-xs"
                        >
                          <option value="">No division</option>
                          {divisions.map((d) => (
                            <option key={d.id} value={d.name}>
                              {d.name}
                            </option>
                          ))}
                        </select>
                      ) : null}

                      <select
                        aria-label={`Change role for ${displayName}`}
                        value={selectedRole}
                        disabled={isRowBusy}
                        onChange={(e) =>
                          setSelectedRoleByUser((prev) => ({ ...prev, [m.user_id]: e.target.value }))
                        }
                        className="dossier-input min-h-[44px] w-full py-1.5 text-base sm:min-h-0 sm:w-auto sm:min-w-[155px] sm:text-xs"
                      >
                        <option value="">New rank…</option>
                        {roles.map((r) => (
                          <option
                            key={r.role_id}
                            value={r.role_id}
                            disabled={r.role_id === m.highest_role_id}
                          >
                            {r.name}
                            {r.role_id === m.highest_role_id ? " (Current)" : ""}
                          </option>
                        ))}
                      </select>

                      <input
                        type="text"
                        aria-label={`Promotion note for ${displayName}`}
                        value={reasonByUser[m.user_id] ?? ""}
                        disabled={isRowBusy}
                        onChange={(e) =>
                          setReasonByUser((prev) => ({ ...prev, [m.user_id]: e.target.value }))
                        }
                        maxLength={500}
                        placeholder="Optional note…"
                        className="dossier-input min-h-[44px] w-full py-1.5 text-base sm:min-h-0 sm:w-40 sm:text-xs"
                      />

                      <button
                        type="button"
                        onClick={() => void handlePromote(m)}
                        disabled={!selectedRole || isRowBusy}
                        className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-[#343b4a] bg-[#f3f4f6] px-3.5 py-1.5 text-xs font-semibold text-[#0a0b0e] hover:bg-[#e5e7eb] disabled:cursor-not-allowed disabled:opacity-45 sm:min-h-0"
                      >
                        {isRowBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <ArrowUpDown className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>Swap</span>
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setDisciplineTarget(m)}
                        className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#232732] bg-[#111318] px-3 py-1.5 text-xs font-medium text-[#9aa3b2] hover:border-[#343b4a] hover:text-[#f3f4f6] sm:min-h-0 sm:flex-none"
                      >
                        <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Records</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setCkError(null);
                          setCkTarget(m);
                        }}
                        disabled={isRowBusy}
                        className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#b43b40] bg-[#b43b40] px-3 py-1.5 text-xs font-semibold text-[#f3f4f6] hover:bg-[#c5444a] disabled:opacity-45 sm:min-h-0 sm:flex-none"
                      >
                        <UserX className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>CK</span>
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <ConfirmReasonModal
        open={ckTarget !== null}
        variant="ck"
        characterName={ckTarget?.characterName ?? null}
        applicantUsername={ckTarget?.username ?? "member"}
        submitting={ckSubmitting}
        error={ckError}
        onClose={() => {
          if (!ckSubmitting) setCkTarget(null);
        }}
        onConfirm={handleConfirmCk}
      />

      <MemberDisciplineModal
        member={disciplineTarget}
        onClose={() => setDisciplineTarget(null)}
        onChanged={async () => {
          await loadRoster(true);
        }}
      />
    </div>
  );
}
