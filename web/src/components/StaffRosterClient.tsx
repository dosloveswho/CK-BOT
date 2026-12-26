"use client";

import { useCallback, useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  AlertCircle,
  ArrowUpDown,
  CheckCircle2,
  ClipboardList,
  Download,
  Loader2,
  RefreshCw,
  Search,
  ShieldAlert,
  UserX,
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
import { BulkRoleUpdatePanel } from "./BulkRoleUpdatePanel";
import { ConfirmReasonModal } from "./ConfirmReasonModal";
import { DiscordMark } from "./DiscordMark";
import { MemberDisciplineModal } from "./MemberDisciplineModal";
import { StaffTabs } from "./StaffTabs";
import { TimestampText } from "./TimestampText";

interface SyncJobSummary {
  id: string;
  status: string;
  last_error: string | null;
  created_at: string;
  completed_at: string | null;
}

export function StaffRosterClient({ initialUser }: { initialUser: SessionUser | null }) {
  const [user, setUser] = useState<SessionUser | null>(initialUser);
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
  const [selectedRoleByUser, setSelectedRoleByUser] = useState<Record<string, string>>({});
  const [reasonByUser, setReasonByUser] = useState<Record<string, string>>({});
  const [busyUser, setBusyUser] = useState<string | null>(null);
  const [divisionBusyUser, setDivisionBusyUser] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);

  const [ckTarget, setCkTarget] = useState<RosterMemberItem | null>(null);
  const [ckError, setCkError] = useState<string | null>(null);
  const [disciplineTarget, setDisciplineTarget] = useState<RosterMemberItem | null>(null);

  const loadRoster = useCallback(
    async (silent = false) => {
      if (!user) return;
      if (silent) setRefreshing(true);
      else setLoading(true);
      setError(null);
      setForbidden(null);
      try {
        const res = await fetch("/api/staff/roster", { cache: "no-store", credentials: "same-origin" });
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
          setError(payload?.error || "Failed to load faction roster.");
          return;
        }
        const json = (await res.json()) as {
          members: RosterMemberItem[];
          allowlistedRoles: GuildRoleCacheRow[];
          displayRoles?: GuildRoleCacheRow[];
          divisions?: DivisionConfig[];
          latestSyncJob?: SyncJobSummary | null;
        };
        setMembers(json.members);
        setRoles(json.allowlistedRoles);
        setDisplayRoles(json.displayRoles ?? json.allowlistedRoles);
        setDivisions(Array.isArray(json.divisions) ? json.divisions : []);
        return json.latestSyncJob ?? null;
      } catch {
        setError("Network error while loading roster.");
        return null;
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [user],
  );

  useEffect(() => {
    if (user) void loadRoster();
  }, [user, loadRoster]);

  const handlePromote = async (member: RosterMemberItem) => {
    const newRoleId = selectedRoleByUser[member.user_id];
    if (!newRoleId || busyUser) return;
    setBusyUser(member.user_id);
    setBannerSuccess(null);
    setBannerError(null);
    try {
      const res = await fetch(`/api/staff/roster/${member.user_id}/promote`, {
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
        setBannerError(payload?.error || "Could not queue rank change.");
        return;
      }
      setSelectedRoleByUser((prev) => ({ ...prev, [member.user_id]: "" }));
      setReasonByUser((prev) => ({ ...prev, [member.user_id]: "" }));
      setBannerSuccess(`Rank change queued for ${member.characterName || member.username}.`);
      await loadRoster(true);
    } catch {
      setBannerError("Network error while queuing promotion.");
    } finally {
      setBusyUser(null);
    }
  };

  const handleConfirmCk = async (reason: string) => {
    if (!ckTarget || busyUser) return;
    setBusyUser(ckTarget.user_id);
    setCkError(null);
    setBannerSuccess(null);
    setBannerError(null);
    try {
      const res = await fetch(`/api/staff/roster/${ckTarget.user_id}/ck`, {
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
      setBannerSuccess(`Direct CK queued for ${ckTarget.characterName || ckTarget.username}.`);
      setCkTarget(null);
      await loadRoster(true);
    } catch {
      setCkError("Network error while queuing CK.");
    } finally {
      setBusyUser(null);
    }
  };

  const handleForceSync = async () => {
    if (syncingDiscord) return;
    setSyncingDiscord(true);
    setBannerSuccess(null);
    setBannerError(null);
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
        setBannerError((payload as ApiErrorResponse | null)?.error || "Failed to queue Discord sync.");
        setSyncingDiscord(false);
        return;
      }
      const targetJobId = (payload as { jobId?: string }).jobId;
      setBannerSuccess("Discord sync queued — waiting for bot to update member cache…");

      // Poll up to ~30s for the Railway bot to finish syncing roles & members.
      let finished = false;
      for (let attempt = 0; attempt < 12; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 2500));
        const syncJob = await loadRoster(true);
        if (syncJob && (!targetJobId || syncJob.id === targetJobId)) {
          if (syncJob.status === "COMPLETED") {
            setBannerSuccess("Discord roster synced live!");
            finished = true;
            break;
          }
          if (syncJob.status === "FAILED") {
            setBannerError(syncJob.last_error || "Discord roster sync failed on the bot.");
            finished = true;
            break;
          }
        }
      }
      if (!finished) {
        setBannerSuccess("Sync is still running on the bot — hit Refresh in a moment.");
      }
    } catch {
      setBannerError("Network error while requesting Discord sync.");
    } finally {
      setSyncingDiscord(false);
    }
  };

  const handleExportJson = () => {
    const payload = members.map((m) => ({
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
    link.download = `faction-roster-${stamp}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleSetDivision = async (member: RosterMemberItem, newDivision: string) => {
    if (divisionBusyUser) return;
    setDivisionBusyUser(member.user_id);
    setBannerSuccess(null);
    setBannerError(null);
    try {
      const res = await fetch(`/api/staff/roster/${member.user_id}/division`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ division: newDivision || null }),
      });
      if (!res.ok) {
        const p = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        setBannerError(p?.error || "Could not update division.");
        return;
      }
      setMembers((prev) =>
        prev.map((m) => (m.user_id === member.user_id ? { ...m, division: newDivision || null } : m)),
      );
      setBannerSuccess(
        newDivision
          ? `Assigned ${member.characterName || member.username} to ${newDivision}.`
          : `Cleared division for ${member.characterName || member.username}.`,
      );
    } catch {
      setBannerError("Network error while updating division.");
    } finally {
      setDivisionBusyUser(null);
    }
  };

  if (!user) {
    return (
      <section className="dossier-card mx-auto max-w-lg p-8 text-center">
        <h1 className="text-xl font-semibold text-[#f3f4f6]">Staff Sign In Required</h1>
        <a
          href="/api/auth/login?next=/staff/roster"
          className="mt-5 inline-flex items-center gap-2 rounded-lg border border-[#343b4a] bg-[#f3f4f6] px-5 py-2.5 text-sm font-semibold text-[#0a0b0e]"
        >
          <DiscordMark className="h-4 w-4" />
          <span>Sign in as Staff</span>
        </a>
      </section>
    );
  }

  if (forbidden) {
    return (
      <section className="dossier-card mx-auto max-w-lg p-8 text-center">
        <ShieldAlert className="mx-auto h-8 w-8 text-[#d94f56]" />
        <h1 className="mt-3 text-lg font-semibold text-[#f3f4f6]">Access Restricted</h1>
        <p className="mt-2 text-sm text-[#9aa3b2]">{forbidden}</p>
      </section>
    );
  }

  const roleColorMap = new Map(displayRoles.map((r) => [r.role_id, roleColorToHex(r.color)]));
  const displayRoleMap = new Map(displayRoles.map((r) => [r.role_id, r]));
  const divisionColorMap = new Map(divisions.map((d) => [d.name, d.color]));
  const q = search.trim().toLowerCase();
  const filtered = members.filter((m) => {
    if (roleFilter !== "ALL" && m.highest_role_id !== roleFilter) return false;
    if (divisionFilter === "__NONE__" && m.division) return false;
    if (divisionFilter !== "ALL" && divisionFilter !== "__NONE__" && m.division !== divisionFilter) {
      return false;
    }
    if (!q) return true;
    return (
      (m.characterName ?? "").toLowerCase().includes(q) ||
      (m.global_name ?? "").toLowerCase().includes(q) ||
      (m.division ?? "").toLowerCase().includes(q) ||
      m.username.toLowerCase().includes(q) ||
      m.user_id.includes(q)
    );
  });

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[#697282]">
            Administration · Direct Rank Control
          </p>
          <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-[#f3f4f6] sm:text-3xl">
            Live Faction Roster
          </h1>
          <StaffTabs active="roster" />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleForceSync()}
            disabled={syncingDiscord || loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#d99a2b]/50 bg-[#d99a2b]/12 px-3 py-2 text-xs font-semibold text-[#ecc16b] hover:bg-[#d99a2b]/20 disabled:opacity-50"
          >
            {syncingDiscord ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Zap className="h-3.5 w-3.5" />
            )}
            <span>{syncingDiscord ? "Syncing…" : "Force Sync Discord"}</span>
          </button>

          <button
            type="button"
            onClick={handleExportJson}
            disabled={members.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#232732] bg-[#111318] px-3 py-2 text-xs font-medium text-[#9aa3b2] hover:border-[#343b4a] hover:text-[#f3f4f6] disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export JSON</span>
          </button>

          <button
            type="button"
            onClick={() => void loadRoster(true)}
            disabled={refreshing || loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#232732] bg-[#111318] px-3 py-2 text-xs font-medium text-[#9aa3b2] hover:border-[#343b4a] hover:text-[#f3f4f6] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>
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

      <BulkRoleUpdatePanel
        onApplied={async () => {
          await loadRoster(true);
        }}
      />

      <section className="dossier-card space-y-4 p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setRoleFilter("ALL")}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
                roleFilter === "ALL"
                  ? "border-[#343b4a] bg-[#1c2029] text-[#f3f4f6]"
                  : "border-transparent text-[#9aa3b2] hover:bg-[#171a21]"
              }`}
            >
              All ({members.length})
            </button>
            {displayRoles.map((r) => {
              const count = members.filter((m) => m.highest_role_id === r.role_id).length;
              return (
                <button
                  key={r.role_id}
                  type="button"
                  onClick={() => setRoleFilter(r.role_id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium ${
                    roleFilter === r.role_id
                      ? "border-[#343b4a] bg-[#1c2029] text-[#f3f4f6]"
                      : "border-transparent text-[#9aa3b2] hover:bg-[#171a21]"
                  }`}
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: roleColorToHex(r.color) }}
                  />
                  <span>{r.name}</span>
                  {!r.allowlisted ? (
                    <span className="font-mono text-[9px] uppercase tracking-wider text-[#697282]">
                      View
                    </span>
                  ) : null}
                  <span className="font-mono text-[10px] text-[#697282]">{count}</span>
                </button>
              );
            })}
          </div>

          <div className="relative w-full sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#697282]" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, @user, ID, division…"
              className="dossier-input pl-9"
            />
          </div>
        </div>

        {divisions.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-[#232732]/70 pt-3">
            <span className="mr-1 font-mono text-[10px] uppercase tracking-wider text-[#697282]">
              Division:
            </span>
            <button
              type="button"
              onClick={() => setDivisionFilter("ALL")}
              className={`rounded-md border px-2.5 py-1 text-[11px] font-medium ${
                divisionFilter === "ALL"
                  ? "border-[#343b4a] bg-[#1c2029] text-[#f3f4f6]"
                  : "border-transparent text-[#9aa3b2] hover:bg-[#171a21]"
              }`}
            >
              All
            </button>
            {divisions.map((d) => {
              const count = members.filter((m) => m.division === d.name).length;
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => setDivisionFilter(d.name)}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium ${
                    divisionFilter === d.name
                      ? "border-[#343b4a] bg-[#1c2029] text-[#f3f4f6]"
                      : "border-transparent text-[#9aa3b2] hover:bg-[#171a21]"
                  }`}
                >
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: d.color }} />
                  <span>{d.name}</span>
                  <span className="font-mono text-[10px] text-[#697282]">{count}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setDivisionFilter("__NONE__")}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium ${
                divisionFilter === "__NONE__"
                  ? "border-[#343b4a] bg-[#1c2029] text-[#f3f4f6]"
                  : "border-transparent text-[#9aa3b2] hover:bg-[#171a21]"
              }`}
            >
              <span>Unassigned</span>
              <span className="font-mono text-[10px] text-[#697282]">
                {members.filter((m) => !m.division).length}
              </span>
            </button>
          </div>
        ) : null}

        {loading && members.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm text-[#9aa3b2]">
            <Loader2 className="h-4 w-4 animate-spin text-[#d99a2b]" />
            <span>Loading roster…</span>
          </div>
        ) : error && members.length === 0 ? (
          <p className="py-8 text-center text-sm text-[#e6787d]">{error}</p>
        ) : filtered.length === 0 ? (
          <p className="py-10 text-center text-sm text-[#9aa3b2]">
            No synced members found. Make sure the Railway bot has synced{" "}
            <span className="font-mono text-[#f3f4f6]">guild_members_cache</span>.
          </p>
        ) : (
          <div className="space-y-2.5">
            {filtered.map((m) => {
              const displayName = m.characterName || m.global_name || m.username;
              const selectedRole = selectedRoleByUser[m.user_id] ?? "";
              return (
                <div
                  key={m.user_id}
                  className="flex flex-col gap-3 rounded-lg border border-[#232732] bg-[#171a21]/60 p-4 lg:flex-row lg:items-center lg:justify-between"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <Image
                      src={m.avatarUrl}
                      alt={displayName}
                      width={36}
                      height={36}
                      unoptimized
                      className="h-9 w-9 shrink-0 rounded-full border border-[#232732] object-cover"
                    />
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
                          {m.highest_role_id && displayRoleMap.get(m.highest_role_id)?.allowlisted === false ? (
                            <span className="font-mono text-[9px] uppercase tracking-wider text-[#697282]">
                              Display
                            </span>
                          ) : null}
                        </span>
                        {m.division ? (
                          <span
                            className="inline-flex items-center gap-1 rounded-full border border-[#232732] bg-[#111318] px-2 py-0.5 font-mono text-[10px] text-[#c9d1df]"
                            style={{
                              borderColor: `${divisionColorMap.get(m.division) ?? "#697282"}55`,
                            }}
                          >
                            <span
                              className="h-1.5 w-1.5 rounded-full"
                              style={{ backgroundColor: divisionColorMap.get(m.division) ?? "#697282" }}
                            />
                            <span>{m.division}</span>
                          </span>
                        ) : null}
                        {(m.strikeCount ?? 0) > 0 ? (
                          <button
                            type="button"
                            onClick={() => setDisciplineTarget(m)}
                            title={`${m.strikeCount} active strike(s)`}
                            className="rounded-full border border-[#d94f56]/40 bg-[#d94f56]/12 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#e6787d]"
                          >
                            {m.strikeCount}S
                          </button>
                        ) : null}
                        {(m.warningCount ?? 0) > 0 ? (
                          <button
                            type="button"
                            onClick={() => setDisciplineTarget(m)}
                            title={`${m.warningCount} active warning(s)`}
                            className="rounded-full border border-[#d99a2b]/40 bg-[#d99a2b]/12 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#ecc16b]"
                          >
                            {m.warningCount}W
                          </button>
                        ) : null}
                        {(m.commendationCount ?? 0) > 0 ? (
                          <button
                            type="button"
                            onClick={() => setDisciplineTarget(m)}
                            title={`${m.commendationCount} commendation(s)`}
                            className="rounded-full border border-[#34a874]/40 bg-[#34a874]/12 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#7fd1aa]"
                          >
                            {m.commendationCount}C
                          </button>
                        ) : null}
                        <BotSyncBadge
                          status={m.latestJob?.status}
                          hasError={Boolean(m.latestJob?.last_error)}
                        />
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[11px] text-[#697282]">
                        <span>@{m.username}</span>
                        <span>{m.user_id}</span>
                        {m.joined_at ? (
                          <span>
                            Joined <TimestampText iso={m.joined_at} mode="datetime" />
                          </span>
                        ) : null}
                        {m.applicationId ? (
                          <Link
                            href={`/staff/applications/${m.applicationId}`}
                            className="text-[#d99a2b] hover:underline"
                          >
                            Dossier →
                          </Link>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {divisions.length > 0 ? (
                      <select
                        aria-label={`Assign division for ${displayName}`}
                        value={m.division ?? ""}
                        disabled={divisionBusyUser === m.user_id}
                        onChange={(e) => void handleSetDivision(m, e.target.value)}
                        className="dossier-input w-auto min-w-[125px] py-1.5 text-xs"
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
                      onChange={(e) =>
                        setSelectedRoleByUser((prev) => ({ ...prev, [m.user_id]: e.target.value }))
                      }
                      className="dossier-input w-auto min-w-[150px] py-1.5 text-xs"
                    >
                      <option value="">New rank…</option>
                      {roles.map((r) => (
                        <option key={r.role_id} value={r.role_id} disabled={r.role_id === m.highest_role_id}>
                          {r.name}
                          {r.role_id === m.highest_role_id ? " (Current)" : ""}
                        </option>
                      ))}
                    </select>

                    <input
                      type="text"
                      value={reasonByUser[m.user_id] ?? ""}
                      onChange={(e) =>
                        setReasonByUser((prev) => ({ ...prev, [m.user_id]: e.target.value }))
                      }
                      maxLength={500}
                      placeholder="Optional note…"
                      className="dossier-input w-36 py-1.5 text-xs"
                    />

                    <button
                      type="button"
                      onClick={() => void handlePromote(m)}
                      disabled={!selectedRole || busyUser !== null}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#d99a2b] bg-[#d99a2b] px-3 py-1.5 text-xs font-semibold text-[#0a0b0e] hover:bg-[#e5a83c] disabled:opacity-45"
                    >
                      <ArrowUpDown className="h-3.5 w-3.5" />
                      <span>Swap</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setDisciplineTarget(m)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#232732] bg-[#111318] px-2.5 py-1.5 text-xs font-medium text-[#9aa3b2] hover:border-[#343b4a] hover:text-[#f3f4f6]"
                    >
                      <ClipboardList className="h-3.5 w-3.5" />
                      <span>Records</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setCkError(null);
                        setCkTarget(m);
                      }}
                      disabled={busyUser !== null}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#b43b40] bg-[#b43b40]/15 px-3 py-1.5 text-xs font-semibold text-[#ef8e92] hover:bg-[#b43b40]/25 disabled:opacity-45"
                    >
                      <UserX className="h-3.5 w-3.5" />
                      <span>CK</span>
                    </button>
                  </div>
                </div>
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
        submitting={busyUser !== null}
        error={ckError}
        onClose={() => {
          if (!busyUser) setCkTarget(null);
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
