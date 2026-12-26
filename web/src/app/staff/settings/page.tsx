import { Navbar } from "@/components/Navbar";
import { StaffSettingsClient } from "@/components/StaffSettingsClient";
import { readSession, toSessionUser } from "@/lib/auth";
import { getPublicFactionName } from "@/lib/env";

export const dynamic = "force-dynamic";
export const metadata = { title: "Staff · Settings" };

export default async function StaffSettingsPage() {
  const session = await readSession();
  const user = session ? toSessionUser(session) : null;
  const factionName = getPublicFactionName();

  return (
    <>
      <Navbar factionName={factionName} user={user} />
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-10 sm:px-6 sm:py-12">
        <StaffSettingsClient initialUser={user} />
      </main>
    </>
  );
}
