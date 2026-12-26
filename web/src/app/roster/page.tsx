import Link from "next/link";
import { Lock, Users } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import {
  PublicRosterClient,
  type PublicRosterMember,
} from "@/components/PublicRosterClient";
import { readSession, toSessionUser } from "@/lib/auth";
import { buildDiscordAvatarUrl } from "@/lib/discord";
import { getEnv, getPublicFactionName } from "@/lib/env";
import { getPortalSettings } from "@/lib/settings";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { DivisionConfig, GuildMemberCacheRow, GuildRoleCacheRow } from "@/lib/types";

export const dynamic = "force-dynamic";
export const metadata = { title: "Roster" };

export default async function PublicRosterPage() {
  const [session, settings] = await Promise.all([readSession(), getPortalSettings()]);
  const user = session ? toSessionUser(session) : null;
  const factionName = getPublicFactionName();

  let roles: GuildRoleCacheRow[] = [];
  let members: PublicRosterMember[] = [];
  const divisions: DivisionConfig[] = Array.isArray(settings.divisions_json)
    ? settings.divisions_json
    : [];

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
          .select("role_id,name,color,position,allowlisted,updated_at")
          .order("position", { ascending: false }),
      ]);

      roles = ((rolesRes.data ?? []) as GuildRoleCacheRow[]).filter((role) =>
        !role.allowlisted ? true : allowlistSet.size === 0 ? true : allowlistSet.has(role.role_id),
      );
      members = ((membersRes.data ?? []) as GuildMemberCacheRow[]).map((member) => ({
        id: member.user_id,
        name: member.nickname || member.global_name || member.username,
        avatarUrl: buildDiscordAvatarUrl(member.user_id, member.avatar),
        highestRoleId: member.highest_role_id ?? null,
        division: member.division ?? null,
      }));
    } catch {
      roles = [];
      members = [];
    }
  }

  return (
    <>
      <Navbar factionName={factionName} user={user} />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-10 sm:px-6 sm:py-12">
        <header className="mb-8">
          <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[#858e9e]">
            {factionName} · Hierarchy
          </p>
          <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-[#f3f4f6] sm:text-3xl">
            Faction Roster
          </h1>
        </header>

        {!settings.public_roster_enabled ? (
          <section className="dossier-card mx-auto max-w-lg p-8 text-center sm:p-10">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-[#232732] bg-[#171a21] text-[#858e9e]">
              <Lock className="h-5 w-5" aria-hidden="true" />
            </div>
            <h2 className="mt-4 text-lg font-semibold text-[#f3f4f6]">Roster is Private</h2>
            <p className="mt-2 text-sm leading-relaxed text-[#9aa3b2]">
              The public faction roster is not currently visible to guests.
            </p>
            {user?.isStaff ? (
              <div className="mt-6 flex flex-col justify-center gap-2.5 sm:flex-row">
                <Link
                  href="/staff/roster"
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-[#343b4a] bg-[#171a21] px-4 py-2 text-xs font-medium text-[#f3f4f6] transition-colors hover:bg-[#1c2029]"
                >
                  <Users className="h-3.5 w-3.5 text-[#d99a2b]" aria-hidden="true" />
                  <span>Open Staff Roster</span>
                </Link>
                <Link
                  href="/staff/settings"
                  className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-[#232732] bg-[#111318] px-4 py-2 text-xs font-medium text-[#9aa3b2] transition-colors hover:border-[#343b4a] hover:text-[#f3f4f6]"
                >
                  Enable in Settings
                </Link>
              </div>
            ) : null}
          </section>
        ) : (
          <PublicRosterClient roles={roles} members={members} divisions={divisions} />
        )}
      </main>
    </>
  );
}
