import Link from "next/link";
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
        <header className="mb-8 border-b border-[#2c2b28] pb-4">
          <h1 className="font-display text-3xl font-bold uppercase tracking-tight text-[#ece8df] sm:text-4xl">
            Roster
          </h1>
        </header>

        {!settings.public_roster_enabled ? (
          <section className="max-w-md border-t-2 border-[#2c2b28] pt-6">
            <h2 className="font-display text-2xl font-bold uppercase tracking-tight text-[#ece8df]">
              Private
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[#b4afa3]">
              The public roster is not currently enabled.
            </p>
            {user?.isStaff ? (
              <div className="mt-5 flex flex-wrap items-center gap-4 text-sm">
                <Link
                  href="/staff/roster"
                  className="text-[#d1b470] underline-offset-4 hover:underline"
                >
                  Open Staff Roster
                </Link>
                <Link
                  href="/staff/settings"
                  className="text-[#b4afa3] underline-offset-4 hover:text-[#ece8df] hover:underline"
                >
                  Settings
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
