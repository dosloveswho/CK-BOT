"use client";

import { useMemo, useState } from "react";
import { Search, Users, X } from "lucide-react";
import { roleColorToHex } from "@/lib/formatting";
import type { DivisionConfig, GuildRoleCacheRow } from "@/lib/types";
import { UserAvatar } from "./UserAvatar";

export interface PublicRosterMember {
  id: string;
  name: string;
  avatarUrl: string;
  highestRoleId: string | null;
  division: string | null;
}

interface PublicRosterClientProps {
  roles: GuildRoleCacheRow[];
  members: PublicRosterMember[];
  divisions: DivisionConfig[];
}

export function PublicRosterClient({
  roles,
  members,
  divisions,
}: PublicRosterClientProps) {
  const [search, setSearch] = useState("");
  const [divisionFilter, setDivisionFilter] = useState<string>("ALL");
  const [showEmptyRanks, setShowEmptyRanks] = useState(false);

  const divisionColorMap = useMemo(
    () => new Map(divisions.map((d) => [d.name, d.color])),
    [divisions],
  );

  const divisionCounts = useMemo(() => {
    const counts = new Map<string, number>();
    let unassigned = 0;
    for (const member of members) {
      if (member.division) {
        counts.set(member.division, (counts.get(member.division) ?? 0) + 1);
      } else {
        unassigned += 1;
      }
    }
    return { counts, unassigned };
  }, [members]);

  const filteredMembers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return members.filter((member) => {
      if (divisionFilter === "__NONE__" && member.division) return false;
      if (
        divisionFilter !== "ALL" &&
        divisionFilter !== "__NONE__" &&
        member.division !== divisionFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        member.name.toLowerCase().includes(q) ||
        (member.division ?? "").toLowerCase().includes(q)
      );
    });
  }, [members, divisionFilter, search]);

  const grouped = useMemo(() => {
    const byRole = new Map<string, PublicRosterMember[]>();
    for (const member of filteredMembers) {
      if (!member.highestRoleId) continue;
      const bucket = byRole.get(member.highestRoleId);
      if (bucket) {
        bucket.push(member);
      } else {
        byRole.set(member.highestRoleId, [member]);
      }
    }

    return roles.map((role) => ({
      role,
      members: (byRole.get(role.role_id) ?? []).sort((a, b) =>
        a.name.localeCompare(b.name),
      ),
    }));
  }, [roles, filteredMembers]);

  const visibleGroups = showEmptyRanks
    ? grouped
    : grouped.filter((group) => group.members.length > 0);
  const emptyCount = grouped.filter((group) => group.members.length === 0).length;
  const hasActiveFilter = search.trim().length > 0 || divisionFilter !== "ALL";

  return (
    <div className="space-y-6">
      <section className="dossier-card space-y-4 p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-sm">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#858e9e]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search member or division…"
              aria-label="Search roster"
              className="dossier-input pl-9 pr-10"
            />
            {search ? (
              <button
                type="button"
                onClick={() => setSearch("")}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-[#858e9e] hover:text-[#f3f4f6]"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <span className="font-mono text-xs text-[#858e9e]">
              {filteredMembers.length}{" "}
              {filteredMembers.length === 1 ? "member" : "members"}
            </span>
            {emptyCount > 0 ? (
              <button
                type="button"
                onClick={() => setShowEmptyRanks((prev) => !prev)}
                className="inline-flex min-h-[36px] items-center rounded-lg border border-[#232732] bg-[#171a21] px-3 text-xs font-medium text-[#9aa3b2] transition-colors hover:border-[#343b4a] hover:text-[#f3f4f6]"
              >
                {showEmptyRanks ? "Hide empty ranks" : `Show empty ranks (${emptyCount})`}
              </button>
            ) : null}
          </div>
        </div>

        {divisions.length > 0 ? (
          <div className="no-scrollbar -mx-4 flex items-center gap-1.5 overflow-x-auto border-t border-[#232732]/70 px-4 pt-3 sm:mx-0 sm:flex-wrap sm:px-0">
            <span className="mr-1 shrink-0 font-mono text-[10px] uppercase tracking-wider text-[#858e9e]">
              Division:
            </span>
            <button
              type="button"
              onClick={() => setDivisionFilter("ALL")}
              className={`inline-flex min-h-[36px] shrink-0 items-center whitespace-nowrap rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                divisionFilter === "ALL"
                  ? "border-[#343b4a] bg-[#1c2029] text-[#f3f4f6]"
                  : "border-transparent text-[#9aa3b2] hover:bg-[#171a21] hover:text-[#f3f4f6]"
              }`}
            >
              All ({members.length})
            </button>
            {divisions.map((div) => {
              const count = divisionCounts.counts.get(div.name) ?? 0;
              return (
                <button
                  key={div.id}
                  type="button"
                  onClick={() => setDivisionFilter(div.name)}
                  className={`inline-flex min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                    divisionFilter === div.name
                      ? "border-[#343b4a] bg-[#1c2029] text-[#f3f4f6]"
                      : "border-transparent text-[#9aa3b2] hover:bg-[#171a21] hover:text-[#f3f4f6]"
                  }`}
                >
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: div.color }}
                    aria-hidden="true"
                  />
                  <span>{div.name}</span>
                  <span className="font-mono text-[10px] text-[#858e9e]">{count}</span>
                </button>
              );
            })}
            {divisionCounts.unassigned > 0 ? (
              <button
                type="button"
                onClick={() => setDivisionFilter("__NONE__")}
                className={`inline-flex min-h-[36px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                  divisionFilter === "__NONE__"
                    ? "border-[#343b4a] bg-[#1c2029] text-[#f3f4f6]"
                    : "border-transparent text-[#9aa3b2] hover:bg-[#171a21] hover:text-[#f3f4f6]"
                }`}
              >
                <span>Unassigned</span>
                <span className="font-mono text-[10px] text-[#858e9e]">
                  {divisionCounts.unassigned}
                </span>
              </button>
            ) : null}
          </div>
        ) : null}
      </section>

      {visibleGroups.length === 0 ? (
        <section className="dossier-card flex flex-col items-center justify-center px-6 py-14 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#232732] bg-[#171a21] text-[#858e9e]">
            <Users className="h-5 w-5" aria-hidden="true" />
          </div>
          <h2 className="mt-4 text-base font-semibold text-[#f3f4f6]">
            {hasActiveFilter ? "No matching members" : "Roster is currently empty"}
          </h2>
          <p className="mt-1 max-w-sm text-sm text-[#9aa3b2]">
            {hasActiveFilter
              ? "Try clearing your search or selecting another division filter."
              : "Synced faction members will appear here once assigned a rank."}
          </p>
          {hasActiveFilter ? (
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setDivisionFilter("ALL");
              }}
              className="mt-5 inline-flex min-h-[40px] items-center rounded-lg border border-[#343b4a] bg-[#171a21] px-4 text-xs font-medium text-[#f3f4f6] transition-colors hover:bg-[#1c2029]"
            >
              Clear Filters
            </button>
          ) : null}
        </section>
      ) : (
        <div className="space-y-5">
          {visibleGroups.map(({ role, members: rankMembers }) => (
            <section key={role.role_id} className="dossier-card p-5 sm:p-6">
              <div className="flex items-center justify-between border-b border-[#232732] pb-3">
                <div className="flex items-center gap-2.5">
                  <span
                    className="h-3 w-3 shrink-0 rounded-full ring-1 ring-white/15"
                    style={{ backgroundColor: roleColorToHex(role.color) }}
                    aria-hidden="true"
                  />
                  <h2 className="text-base font-semibold text-[#f3f4f6]">{role.name}</h2>
                </div>
                <span className="font-mono text-xs text-[#858e9e]">{rankMembers.length}</span>
              </div>

              {rankMembers.length === 0 ? (
                <p className="mt-3 text-xs text-[#858e9e]">No members currently at this rank.</p>
              ) : (
                <div className="mt-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {rankMembers.map((member) => (
                    <div
                      key={member.id}
                      className="flex items-center gap-3 rounded-lg border border-[#232732] bg-[#171a21]/70 px-3 py-2.5"
                    >
                      <UserAvatar src={member.avatarUrl} alt={member.name} size={32} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium text-[#f3f4f6]">
                          {member.name}
                        </div>
                        {member.division ? (
                          <div className="mt-0.5 inline-flex max-w-full items-center gap-1.5 font-mono text-[11px] text-[#9aa3b2]">
                            <span
                              className="h-1.5 w-1.5 shrink-0 rounded-full"
                              style={{
                                backgroundColor:
                                  divisionColorMap.get(member.division) ?? "#858e9e",
                              }}
                              aria-hidden="true"
                            />
                            <span className="truncate">{member.division}</span>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
