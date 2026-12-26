import Image from "next/image";
import Link from "next/link";
import { Lock, Users } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { readSession, toSessionUser } from "@/lib/auth";
import { buildDiscordAvatarUrl } from "@/lib/discord";
import { getEnv, getPublicFactionName } from "@/lib/env";
import { roleColorToHex } from "@/lib/formatting";
import { getPortalSettings } from "@/lib/settings";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { GuildMemberCacheRow, GuildRoleCacheRow } from "@/lib/types";

export const dynamic = "force-dynamic";
export const metadata = { title: "Roster" };

export default async function PublicRosterPage() {
  const [session, settings] = await Promise.all([readSession(), getPortalSettings()]);
  const user = session ? toSessionUser(session) : null;
  const factionName = getPublicFactionName();

  let grouped: Array<{
    role: GuildRoleCacheRow;
    members: Array<{ id: string; name: string; avatarUrl: string; division: string | null }>;
  }> = [];
  const divisionColorMap = new Map(
    (Array.isArray(settings.divisions_json) ? settings.divisions_json : []).map((d) => [d.name, d.color]),
  );

  if (settings.public_roster_enabled) {
    try {
      const env = getEnv();
      const allowlistSet = new Set(env.APPROVED_ROLE_IDS);
      const supabase = getSupabaseAdmin();
      const [membersRes, rolesRes] = await Promise.all([
        supabase
          .from("guild_members_cache")
          .select("user_id,username,global_name,nickname,avatar,highest_role_id,division")
          .not("highest_role_id", "is", null),
        supabase
          .from("guild_roles_cache")
          .select("*")
          .order("position", { ascending: false }),
      ]);
      const roles = ((rolesRes.data ?? []) as GuildRoleCacheRow[]).filter((r) =>
        !r.allowlisted ? true : allowlistSet.size === 0 ? true : allowlistSet.has(r.role_id),
      );
      const members = (membersRes.data ?? []) as GuildMemberCacheRow[];
      grouped = roles.map((role) => ({
        role,
        members: members
          .filter((m) => m.highest_role_id === role.role_id)
          .map((m) => ({
            id: m.user_id,
            name: m.nickname || m.global_name || m.username,
            avatarUrl: buildDiscordAvatarUrl(m.user_id, m.avatar),
            division: m.division ?? null,
          }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      }));
    } catch {
      grouped = [];
    }
  }

  return (
    <>
      <Navbar factionName={factionName} user={user} />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-10 sm:px-6 sm:py-12">
        <header className="mb-8">
          <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[#697282]">
            {factionName} · Hierarchy
          </p>
          <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-[#f3f4f6] sm:text-3xl">
            Faction Roster
          </h1>
        </header>

        {!settings.public_roster_enabled ? (
          <section className="dossier-card mx-auto max-w-lg p-10 text-center">
            <Lock className="mx-auto h-8 w-8 text-[#697282]" />
            <h2 className="mt-4 text-lg font-semibold text-[#f3f4f6]">Roster is Private</h2>
            <p className="mt-2 text-sm text-[#9aa3b2]">
              The public roster is currently disabled. Staff can enable it in{" "}
              <span className="font-mono text-[#f3f4f6]">Staff → Settings</span>.
            </p>
            {user?.isStaff ? (
              <Link
                href="/staff/roster"
                className="mt-5 inline-flex items-center gap-2 rounded-lg border border-[#343b4a] bg-[#171a21] px-4 py-2 text-xs font-medium text-[#f3f4f6] hover:bg-[#1f242e]"
              >
                <Users className="h-3.5 w-3.5 text-[#d99a2b]" />
                <span>Open Staff Roster</span>
              </Link>
            ) : null}
          </section>
        ) : (
          <div className="space-y-6">
            {grouped.map(({ role, members }) => (
              <section key={role.role_id} className="dossier-card p-5 sm:p-6">
                <div className="flex items-center justify-between border-b border-[#232732] pb-3">
                  <div className="flex items-center gap-2.5">
                    <span
                      className="h-3 w-3 rounded-full ring-1 ring-white/15"
                      style={{ backgroundColor: roleColorToHex(role.color) }}
                    />
                    <h2 className="text-base font-semibold text-[#f3f4f6]">{role.name}</h2>
                  </div>
                  <span className="font-mono text-xs text-[#697282]">{members.length}</span>
                </div>
                {members.length === 0 ? (
                  <p className="mt-3 text-xs text-[#697282]">No members currently at this rank.</p>
                ) : (
                  <div className="mt-4 grid gap-2.5 sm:grid-cols-2 md:grid-cols-3">
                    {members.map((m) => (
                      <div
                        key={m.id}
                        className="flex items-center gap-2.5 rounded-lg border border-[#232732] bg-[#171a21]/70 px-3 py-2"
                      >
                        <Image
                          src={m.avatarUrl}
                          alt={m.name}
                          width={28}
                          height={28}
                          unoptimized
                          className="h-7 w-7 rounded-full border border-[#232732] object-cover"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-medium text-[#f3f4f6]">{m.name}</div>
                          {m.division ? (
                            <div className="mt-0.5 inline-flex items-center gap-1 font-mono text-[10px] text-[#9aa3b2]">
                              <span
                                className="h-1.5 w-1.5 rounded-full"
                                style={{ backgroundColor: divisionColorMap.get(m.division) ?? "#697282" }}
                              />
                              <span className="truncate">{m.division}</span>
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
      </main>
    </>
  );
}
