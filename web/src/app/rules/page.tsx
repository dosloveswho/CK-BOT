import { Navbar } from "@/components/Navbar";
import { RulesClient } from "@/components/RulesClient";
import { readSession, toSessionUser } from "@/lib/auth";
import { getPublicFactionName } from "@/lib/env";

export const dynamic = "force-dynamic";
export const metadata = { title: "Rules" };

export default async function RulesPage() {
  const session = await readSession();
  const user = session ? toSessionUser(session) : null;
  const factionName = getPublicFactionName();

  return (
    <>
      <Navbar factionName={factionName} user={user} />
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-10 sm:px-6 sm:py-12">
        <RulesClient initialUser={user} factionName={factionName} />
      </main>
    </>
  );
}
