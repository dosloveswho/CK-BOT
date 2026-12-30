"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import {
  ChevronDown,
  ChevronUp,
  Download,
  Loader2,
  RefreshCw,
  Search,
  X,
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
  const [syncingDivisions, setSyncingDivisions] = useState(false);
  const [syncingMirrorPull, setSyncingMirrorPull] = useState(false);
  const [exportingBackup, setExportingBackup] = useState(false);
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

  const [openMenu, setOpenMenu] = useState<null | "sync" | "export">(null);
  const menuContainerRef = useRef<HTMLDivElement>(null);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!openMenu) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(event.target as Node)) {
        setOpenMenu(null);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpenMenu(null);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [openMenu]);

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

  const exportRosterByIdJson = (list: RosterMemberItem[], suffix: string) => {
    // Uses Discord userId + role name (no name, no roleId) so it re-imports cleanly across servers.
    const payload = list.map((m) => ({
      userId: m.user_id,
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
    showToast(`Exported ${list.length} member(s) by User ID.`, "success");
  };

  const handleExportBackup = async () => {
    if (exportingBackup) return;
    setExportingBackup(true);
    try {
      const res = await fetch("/api/staff/roster/export", {
        cache: "no-store",
        credentials: "same-origin",
      });
      if (res.status === 401) {
        setUser(null);
        return;
      }
      if (!res.ok) {
        const p = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        showToast(p?.error || "Failed to export saved roles backup.", "error");
        return;
      }
      const truncated = res.headers.get("x-truncated") === "true";
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const stamp = new Date().toISOString().slice(0, 10);
      link.href = url;
      link.download = `saved-roles-backup-${stamp}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      showToast(
        truncated
          ? "Saved roles backup downloaded (capped at 10,000 members)."
          : "Saved roles backup JSON downloaded.",
        truncated ? "info" : "success",
      );
    } catch {
      showToast("Network error while exporting saved roles backup.", "error");
    } finally {
      if (mountedRef.current) setExportingBackup(false);
    }
  };

  const handleSyncDivisions = async () => {
    if (syncingDivisions) return;
    setSyncingDivisions(true);
    try {
      const res = await fetch("/api/staff/roster/sync-divisions", {
        method: "POST",
        credentials: "same-origin",
      });
      const payload = (await res.json().catch(() => null)) as
        | { ok?: true; queued?: number; message?: string }
        | ApiErrorResponse
        | null;
      if (!res.ok) {
        showToast((payload as ApiErrorResponse | null)?.error || "Failed to queue division role sync.", "error");
        return;
      }
      const queued = (payload as { queued?: number }).queued ?? 0;
      if (queued === 0) {
        showToast(
          (payload as { message?: string }).message || "No division role IDs configured to sync.",
          "info",
        );
      } else {
        showToast(`Queued division role sync for ${queued} member(s).`, "success");
      }
    } catch {
      showToast("Network error while queuing division role sync.", "error");
    } finally {
      if (mountedRef.current) setSyncingDivisions(false);
    }
  };

  const handleMirrorPullSync = async () => {
    if (syncingMirrorPull) return;
    setSyncingMirrorPull(true);
    try {
      const res = await fetch("/api/staff/roster/sync-mirror", {
        method: "POST",
        credentials: "same-origin",
      });
      const payload = (await res.json().catch(() => null)) as
        | { ok?: true; jobId?: string; status?: string; reused?: boolean }
        | ApiErrorResponse
        | null;
      if (!res.ok) {
        showToast(
          (payload as ApiErrorResponse | null)?.error || "Failed to queue roles & nicknames sync.",
          "error",
        );
        return;
      }
      const targetJobId = (payload as { jobId?: string }).jobId;
      showToast("Full role, division & nickname sync queued — waiting for bot…", "info");

      if (!targetJobId) {
        await loadRoster(true);
        return;
      }

      let finished = false;
      for (let attempt = 0; attempt < 30; attempt += 1) {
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
          showToast(
            jobJson?.job?.last_error || "Roles, divisions, and nicknames synced!",
            jobJson?.job?.last_error ? "info" : "success",
          );
          await loadRoster(true);
          finished = true;
          break;
        }
        if (jobStatus === "FAILED") {
          showToast(jobJson?.job?.last_error || "Roles & nicknames sync failed.", "error");
          finished = true;
          break;
        }
      }
      if (!finished && mountedRef.current) {
        showToast("Sync is still running on the bot — hit Refresh in a moment.", "info");
      }
    } catch {
      if (mountedRef.current) showToast("Network error while requesting sync.", "error");
    } finally {
      if (mountedRef.current) setSyncingMirrorPull(false);
    }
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
    <div className="space-y-5 sm:space-y-6">
      <header className="space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <h1 className="font-display text-3xl font-bold tracking-[0.02em] text-[#ece8df] sm:text-4xl">
            Roster
          </h1>

          <div
            ref={menuContainerRef}
            className="grid grid-cols-3 gap-2 sm:flex sm:shrink-0 sm:items-center"
          >
            <div className="relative">
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={openMenu === "sync"}
                onClick={() => setOpenMenu((cur) => (cur === "sync" ? null : "sync"))}
                disabled={syncingDiscord || syncingDivisions || syncingMirrorPull || loading}
                className="dossier-btn-primary min-h-[42px] w-full whitespace-nowrap px-3 py-2 text-xs sm:min-h-[36px] sm:w-auto sm:px-3.5"
              >
                {syncingDiscord || syncingDivisions || syncingMirrorPull ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
                ) : null}
                <span>
                  {syncingDiscord || syncingDivisions || syncingMirrorPull ? "Syncing…" : "Sync"}
                </span>
                <ChevronDown
                  className={`h-3.5 w-3.5 shrink-0 transition-transform ${
                    openMenu === "sync" ? "rotate-180" : ""
                  }`}
                  aria-hidden="true"
                />
              </button>

              {openMenu === "sync" ? (
                <div
                  role="menu"
                  aria-label="Sync actions"
                  className="absolute left-0 top-full z-30 mt-1.5 w-[240px] max-w-[calc(100vw-2rem)] divide-y divide-[#2c2b28] rounded-[2px] border border-[#2c2b28] bg-[#181816] sm:left-auto sm:right-0"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOpenMenu(null);
                      void handleForceSync();
                    }}
                    disabled={syncingDiscord || loading}
                    className="flex w-full flex-col items-start gap-0.5 px-3 py-2.5 text-left transition-colors hover:bg-[#1e1e1b] disabled:opacity-50"
                  >
                    <span className="text-xs font-medium text-[#ece8df]">Force Sync Discord</span>
                    <span className="text-[11px] text-[#8f8a7f]">
                      Refresh roster cache from Discord
                    </span>
                  </button>

                  {divisions.length > 0 ? (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOpenMenu(null);
                        void handleSyncDivisions();
                      }}
                      disabled={syncingDivisions || loading}
                      className="flex w-full flex-col items-start gap-0.5 px-3 py-2.5 text-left transition-colors hover:bg-[#1e1e1b] disabled:opacity-50"
                    >
                      <span className="text-xs font-medium text-[#ece8df]">Sync Divisions</span>
                      <span className="text-[11px] text-[#8f8a7f]">
                        Re-push saved division roles
                      </span>
                    </button>
                  ) : null}

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOpenMenu(null);
                      void handleMirrorPullSync();
                    }}
                    disabled={syncingMirrorPull || loading}
                    className="flex w-full flex-col items-start gap-0.5 px-3 py-2.5 text-left transition-colors hover:bg-[#1e1e1b] disabled:opacity-50"
                  >
                    <span className="text-xs font-medium text-[#ece8df]">Sync Roles &amp; Nicks</span>
                    <span className="text-[11px] text-[#8f8a7f]">
                      Sync roles, divisions &amp; nicknames
                    </span>
                  </button>
                </div>
              ) : null}
            </div>

            <div className="relative">
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={openMenu === "export"}
                onClick={() => setOpenMenu((cur) => (cur === "export" ? null : "export"))}
                disabled={exportingBackup || loading}
                className="inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-[2px] border border-[#2c2b28] bg-[#181816] px-3 py-2 text-xs font-medium text-[#ece8df] transition-colors hover:border-[#45433e] hover:bg-[#1e1e1b] disabled:opacity-50 sm:min-h-[36px] sm:w-auto sm:px-3.5"
              >
                {exportingBackup ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
                ) : (
                  <Download className="h-3.5 w-3.5 shrink-0 text-[#b4afa3]" aria-hidden="true" />
                )}
                <span>{exportingBackup ? "Exporting…" : "Export"}</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 shrink-0 text-[#8f8a7f] transition-transform ${
                    openMenu === "export" ? "rotate-180" : ""
                  }`}
                  aria-hidden="true"
                />
              </button>

              {openMenu === "export" ? (
                <div
                  role="menu"
                  aria-label="Export actions"
                  className="absolute left-1/2 top-full z-30 mt-1.5 w-[236px] max-w-[calc(100vw-2rem)] -translate-x-1/2 divide-y divide-[#2c2b28] rounded-[2px] border border-[#2c2b28] bg-[#181816] sm:left-auto sm:right-0 sm:translate-x-0"
                >
                  {hasFilters ? (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOpenMenu(null);
                        exportRosterJson(filteredMembers, "filtered");
                      }}
                      disabled={filteredMembers.length === 0}
                      className="flex w-full flex-col items-start gap-0.5 px-3 py-2.5 text-left transition-colors hover:bg-[#1e1e1b] disabled:opacity-50"
                    >
                      <span className="text-xs font-medium text-[#ece8df]">
                        Export Filtered ({filteredMembers.length})
                      </span>
                      <span className="text-[11px] text-[#8f8a7f]">JSON by character name</span>
                    </button>
                  ) : null}

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOpenMenu(null);
                      exportRosterJson(members, "all");
                    }}
                    disabled={members.length === 0}
                    className="flex w-full flex-col items-start gap-0.5 px-3 py-2.5 text-left transition-colors hover:bg-[#1e1e1b] disabled:opacity-50"
                  >
                    <span className="text-xs font-medium text-[#ece8df]">Export All (Names)</span>
                    <span className="text-[11px] text-[#8f8a7f]">
                      {formatCountLabel(members.length, "member", "members")} by name
                    </span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOpenMenu(null);
                      exportRosterByIdJson(
                        hasFilters ? filteredMembers : members,
                        hasFilters ? "filtered-ids" : "ids",
                      );
                    }}
                    disabled={(hasFilters ? filteredMembers.length : members.length) === 0}
                    className="flex w-full flex-col items-start gap-0.5 px-3 py-2.5 text-left transition-colors hover:bg-[#1e1e1b] disabled:opacity-50"
                  >
                    <span className="text-xs font-medium text-[#ece8df]">
                      {hasFilters ? `Export IDs (${filteredMembers.length})` : "Export IDs"}
                    </span>
                    <span className="text-[11px] text-[#8f8a7f]">
                      User ID + role name ({hasFilters ? filteredMembers.length : members.length})
                    </span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOpenMenu(null);
                      void handleExportBackup();
                    }}
                    disabled={exportingBackup || loading}
                    className="flex w-full flex-col items-start gap-0.5 px-3 py-2.5 text-left transition-colors hover:bg-[#1e1e1b] disabled:opacity-50"
                  >
                    <span className="text-xs font-medium text-[#ece8df]">Export Backup (Full)</span>
                    <span className="text-[11px] text-[#8f8a7f]">
                      Roles, divisions &amp; restore JSON
                    </span>
                  </button>
                </div>
              ) : null}
            </div>

            <button
              type="button"
              onClick={() => {
                setOpenMenu(null);
                void loadRoster(true, true);
              }}
              disabled={refreshing || loading}
              className="inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-[2px] border border-[#2c2b28] bg-[#181816] px-3 py-2 text-xs font-medium text-[#b4afa3] transition-colors hover:border-[#45433e] hover:bg-[#1e1e1b] hover:text-[#ece8df] disabled:opacity-50 sm:min-h-[36px] sm:w-auto sm:px-3.5"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 shrink-0 ${refreshing ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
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

      <div className="space-y-3 border-b border-[#2c2b28] pb-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div className="no-scrollbar flex flex-nowrap items-center gap-4 overflow-x-auto border-b border-[#2c2b28] lg:flex-wrap lg:overflow-visible lg:border-b-0">
            <button
              type="button"
              onClick={() => setRoleFilter("ALL")}
              className={`-mb-px inline-flex min-h-[40px] shrink-0 items-center gap-1.5 border-b-2 pb-2 text-xs font-medium transition-colors sm:min-h-[34px] ${
                roleFilter === "ALL"
                  ? "border-[#ece8df] text-[#ece8df]"
                  : "border-transparent text-[#8f8a7f] hover:text-[#ece8df]"
              }`}
            >
              <span>All</span>
              <span className="font-mono text-[11px] text-[#8f8a7f]">{members.length}</span>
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
                  className={`-mb-px inline-flex min-h-[40px] shrink-0 items-center gap-1.5 border-b-2 pb-2 text-xs font-medium transition-colors sm:min-h-[34px] ${
                    roleFilter === r.role_id
                      ? "border-[#ece8df] text-[#ece8df]"
                      : "border-transparent text-[#8f8a7f] hover:text-[#ece8df]"
                  }`}
                >
                  <span
                    className="h-1.5 w-1.5 rounded-[1px]"
                    style={{ backgroundColor: roleColorToHex(r.color) }}
                  />
                  <span>{r.name}</span>
                  {!r.allowlisted ? (
                    <span className="text-[10px] uppercase tracking-wide text-[#8f8a7f]">
                      Read-only
                    </span>
                  ) : null}
                  <span className="font-mono text-[11px] text-[#8f8a7f]">{count}</span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative w-full sm:w-60">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8f8a7f]"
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
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-[2px] p-1 text-[#8f8a7f] hover:text-[#ece8df]"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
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
              className="dossier-input min-h-[44px] w-full text-base sm:min-h-0 sm:w-auto sm:text-xs"
            >
              <option value="rank">Sort: Rank</option>
              <option value="name">Sort: Name</option>
              <option value="joined">Sort: Joined</option>
              <option value="strikes">Sort: Strikes</option>
            </select>
          </div>
        </div>

        {divisions.length > 0 ? (
          <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto pt-1 sm:flex-wrap sm:overflow-visible">
            <span className="mr-1 shrink-0 text-[11px] font-medium uppercase tracking-wide text-[#8f8a7f]">
              Division:
            </span>
            <button
              type="button"
              onClick={() => setDivisionFilter("ALL")}
              className={`min-h-[38px] shrink-0 rounded-[2px] border px-2.5 py-1 text-xs font-medium transition-colors sm:min-h-[30px] ${
                divisionFilter === "ALL"
                  ? "border-[#ece8df] text-[#ece8df]"
                  : "border-transparent text-[#8f8a7f] hover:text-[#ece8df]"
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
                  className={`inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-[2px] border px-2.5 py-1 text-xs font-medium transition-colors sm:min-h-[30px] ${
                    divisionFilter === d.name
                      ? "border-[#ece8df] text-[#ece8df]"
                      : "border-transparent text-[#8f8a7f] hover:text-[#ece8df]"
                  }`}
                >
                  <span className="h-1.5 w-1.5 rounded-[1px]" style={{ backgroundColor: d.color }} />
                  <span>{d.name}</span>
                  <span className="font-mono text-[11px] text-[#8f8a7f]">{count}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setDivisionFilter("__NONE__")}
              className={`inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-[2px] border px-2.5 py-1 text-xs font-medium transition-colors sm:min-h-[30px] ${
                divisionFilter === "__NONE__"
                  ? "border-[#ece8df] text-[#ece8df]"
                  : "border-transparent text-[#8f8a7f] hover:text-[#ece8df]"
              }`}
            >
              <span>Unassigned</span>
              <span className="font-mono text-[11px] text-[#8f8a7f]">{unassignedCount}</span>
            </button>
          </div>
        ) : null}
      </div>

      {loading && members.length === 0 ? (
        <SkeletonList rows={6} />
      ) : error && members.length === 0 ? (
        <InlineAlert variant="error">{error}</InlineAlert>
      ) : filteredMembers.length === 0 ? (
        <section className="dossier-card px-6 py-12 text-center">
          <p className="text-sm text-[#8f8a7f]">
            {hasFilters && members.length > 0
              ? "No members match your active search or filters."
              : "No synced members found yet. Click Force Sync Discord to populate the roster cache."}
          </p>
          {hasFilters && members.length > 0 ? (
            <button
              type="button"
              onClick={clearFilters}
              className="dossier-btn-primary mt-4 min-h-[40px] px-4 py-1.5 text-xs sm:min-h-0"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Clear Filters</span>
            </button>
          ) : null}
        </section>
      ) : (
        <section className="dossier-card divide-y divide-[#2c2b28]">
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
                className="p-4 transition-colors hover:bg-[#1e1e1b]"
              >
                {/* Row 1: Identity & Inline Tags */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <UserAvatar src={m.avatarUrl} alt={displayName} size={38} />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                        <span className="truncate text-sm font-semibold text-[#ece8df]">
                          {displayName}
                        </span>
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#ece8df]">
                          <span
                            className="h-1.5 w-1.5 rounded-[1px]"
                            style={{
                              backgroundColor: m.highest_role_id
                                ? (roleColorMap.get(m.highest_role_id) ?? "#8f8a7f")
                                : "#8f8a7f",
                            }}
                          />
                          <span>{m.highest_role_name || "Unknown Rank"}</span>
                          {isReadOnlyRole ? (
                            <span
                              title="Outside APPROVED_ROLE_IDS — view-only on web portal"
                              className="text-[10px] uppercase tracking-wide text-[#8f8a7f]"
                            >
                              Read-only
                            </span>
                          ) : null}
                        </span>
                        {m.division ? (
                          <span className="inline-flex items-center gap-1.5 text-xs text-[#b4afa3]">
                            <span
                              className="h-1.5 w-1.5 rounded-[1px]"
                              style={{
                                backgroundColor: divisionColorMap.get(m.division) ?? "#8f8a7f",
                              }}
                            />
                            <span>{m.division}</span>
                          </span>
                        ) : null}
                        {(m.strikeCount ?? 0) > 0 ? (
                          <button
                            type="button"
                            onClick={() => setDisciplineTarget(m)}
                            className="text-[11px] font-medium text-[#d46a6a] hover:underline"
                          >
                            {formatCountLabel(m.strikeCount ?? 0, "Strike", "Strikes")}
                          </button>
                        ) : null}
                        {(m.warningCount ?? 0) > 0 ? (
                          <button
                            type="button"
                            onClick={() => setDisciplineTarget(m)}
                            className="text-[11px] font-medium text-[#d1b470] hover:underline"
                          >
                            {formatCountLabel(m.warningCount ?? 0, "Warn", "Warns")}
                          </button>
                        ) : null}
                        {(m.commendationCount ?? 0) > 0 ? (
                          <button
                            type="button"
                            onClick={() => setDisciplineTarget(m)}
                            className="text-[11px] font-medium text-[#a8b482] hover:underline"
                          >
                            {formatCountLabel(m.commendationCount ?? 0, "Commend", "Commends")}
                          </button>
                        ) : null}
                        <BotSyncBadge
                          status={m.latestJob?.status}
                          hasError={Boolean(m.latestJob?.last_error)}
                        />
                        {m.loa ? (
                          <span className="font-mono text-[11px] text-[#d1b470]">
                            LOA until {m.loa.end_date}
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-[#8f8a7f]">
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
                            className="font-sans text-xs text-[#d1b470] hover:underline"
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
                    className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-[2px] border border-[#2c2b28] bg-transparent px-3 py-1.5 text-xs font-medium text-[#ece8df] md:hidden"
                  >
                    <span>Manage</span>
                    {isExpanded ? (
                      <ChevronUp className="h-3.5 w-3.5 text-[#8f8a7f]" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5 text-[#8f8a7f]" aria-hidden="true" />
                    )}
                  </button>
                </div>

                {/* Row 2: Action Row (always visible on md+, collapsible on mobile) */}
                <div
                  className={`mt-3 border-t border-[#2c2b28]/70 pt-3 ${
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
                      className="dossier-btn-primary min-h-[44px] px-3.5 py-1.5 text-xs sm:min-h-[34px]"
                    >
                      {isRowBusy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : null}
                      <span>Swap</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setDisciplineTarget(m)}
                      className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-[2px] border border-[#2c2b28] bg-transparent px-3 py-1.5 text-xs font-medium text-[#b4afa3] transition-colors hover:border-[#45433e] hover:text-[#ece8df] sm:min-h-[34px] sm:flex-none"
                    >
                      Records
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setCkError(null);
                        setCkTarget(m);
                      }}
                      disabled={isRowBusy}
                      className="dossier-btn-danger min-h-[44px] flex-1 px-3.5 py-1.5 text-xs sm:min-h-[34px] sm:flex-none"
                    >
                      CK
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </section>
      )}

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
