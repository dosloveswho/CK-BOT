"use client";

import { useMemo, useState } from "react";
import { Search, X } from "lucide-react";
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
    <div className="space-y-8">
      {/* Controls strip — flat, unboxed */}
      <div className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-sm">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8f8a7f]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search member or division..."
              aria-label="Search roster"
              className="dossier-input min-h-[44px] pl-9 pr-10 sm:min-h-0"
            />
            {search ? (
              <button
                type="button"
                onClick={() => setSearch("")}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-[2px] text-[#8f8a7f] hover:text-[#ece8df]"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <span className="font-mono text-xs text-[#8f8a7f]">
              {filteredMembers.length} {filteredMembers.length === 1 ? "member" : "members"}
            </span>
            {emptyCount > 0 ? (
              <button
                type="button"
                onClick={() => setShowEmptyRanks((prev) => !prev)}
                className="min-h-[36px] text-xs text-[#b4afa3] underline-offset-4 hover:text-[#ece8df] hover:underline"
              >
                {showEmptyRanks ? "Hide empty ranks" : `Show empty ranks (${emptyCount})`}
              </button>
            ) : null}
          </div>
        </div>

        {divisions.length > 0 ? (
          <div className="no-scrollbar -mx-4 flex items-center gap-4 overflow-x-auto border-b border-[#2c2b28] px-4 sm:mx-0 sm:flex-wrap sm:px-0">
            <button
              type="button"
              onClick={() => setDivisionFilter("ALL")}
              className={`-mb-px inline-flex min-h-[40px] shrink-0 items-center whitespace-nowrap border-b-2 text-xs font-medium transition-colors sm:min-h-[34px] ${
                divisionFilter === "ALL"
                  ? "border-[#ece8df] text-[#ece8df]"
                  : "border-transparent text-[#b4afa3] hover:text-[#ece8df]"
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
                  className={`-mb-px inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 text-xs font-medium transition-colors sm:min-h-[34px] ${
                    divisionFilter === div.name
                      ? "border-[#ece8df] text-[#ece8df]"
                      : "border-transparent text-[#b4afa3] hover:text-[#ece8df]"
                  }`}
                >
                  <span
                    className="h-2 w-2 shrink-0 rounded-[1px]"
                    style={{ backgroundColor: div.color }}
                    aria-hidden="true"
                  />
                  <span>{div.name}</span>
                  <span className="font-mono text-[11px] text-[#8f8a7f]">{count}</span>
                </button>
              );
            })}
            {divisionCounts.unassigned > 0 ? (
              <button
                type="button"
                onClick={() => setDivisionFilter("__NONE__")}
                className={`-mb-px inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 text-xs font-medium transition-colors sm:min-h-[34px] ${
                  divisionFilter === "__NONE__"
                    ? "border-[#ece8df] text-[#ece8df]"
                    : "border-transparent text-[#b4afa3] hover:text-[#ece8df]"
                }`}
              >
                <span>Unassigned</span>
                <span className="font-mono text-[11px] text-[#8f8a7f]">
                  {divisionCounts.unassigned}
                </span>
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {visibleGroups.length === 0 ? (
        <section className="border-t border-[#2c2b28] py-12 text-center">
          <h2 className="font-display text-2xl font-bold uppercase tracking-tight text-[#ece8df]">
            {hasActiveFilter ? "No Matches" : "Roster Empty"}
          </h2>
          <p className="mt-1 text-sm text-[#b4afa3]">
            {hasActiveFilter
              ? "Clear your search or choose another division."
              : "Synced faction members will appear here once assigned a rank."}
          </p>
          {hasActiveFilter ? (
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setDivisionFilter("ALL");
              }}
              className="mt-4 inline-flex min-h-[40px] items-center rounded-[2px] border border-[#45433e] px-4 text-xs font-medium text-[#ece8df] hover:border-[#ece8df]"
            >
              Clear Filters
            </button>
          ) : null}
        </section>
      ) : (
        <div className="space-y-10">
          {visibleGroups.map(({ role, members: rankMembers }) => (
            <section key={role.role_id}>
              <div className="flex items-baseline justify-between gap-4 border-b border-[#2c2b28] pb-2">
                <div className="flex items-center gap-2.5">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-[1px]"
                    style={{ backgroundColor: roleColorToHex(role.color) }}
                    aria-hidden="true"
                  />
                  <h2 className="font-display text-xl font-bold uppercase tracking-tight text-[#ece8df]">
                    {role.name}
                  </h2>
                </div>
                <span className="font-mono text-xs text-[#8f8a7f]">{rankMembers.length}</span>
              </div>

              {rankMembers.length === 0 ? (
                <p className="py-3 text-xs text-[#8f8a7f]">No members at this rank.</p>
              ) : (
                <div className="divide-y divide-[#2c2b28] border-b border-[#2c2b28] sm:grid sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-3">
                  {rankMembers.map((member) => (
                    <div
                      key={member.id}
                      className="flex items-center gap-3 py-3 sm:border-b sm:border-[#2c2b28] sm:pr-4"
                    >
                      <UserAvatar src={member.avatarUrl} alt={member.name} size={28} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium text-[#ece8df]">
                          {member.name}
                        </div>
                        {member.division ? (
                          <div className="mt-0.5 inline-flex max-w-full items-center gap-1.5 text-xs text-[#b4afa3]">
                            <span
                              className="h-1.5 w-1.5 shrink-0 rounded-[1px]"
                              style={{
                                backgroundColor:
                                  divisionColorMap.get(member.division) ?? "#8f8a7f",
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
