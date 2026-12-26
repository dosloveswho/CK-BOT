import { Navbar } from "@/components/Navbar";
import { StaffRosterClient } from "@/components/StaffRosterClient";
import { readSession, toSessionUser } from "@/lib/auth";
import { getPublicFactionName } from "@/lib/env";

export const dynamic = "force-dynamic";
export const metadata = { title: "Staff · Roster" };

export default async function StaffRosterPage() {
  const session = await readSession();
  const user = session ? toSessionUser(session) : null;
  const factionName = getPublicFactionName();

  return (
    <>
      <Navbar factionName={factionName} user={user} />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-10 sm:px-6 sm:py-12">
        <StaffRosterClient initialUser={user} />
      </main>
    </>
  );
}
