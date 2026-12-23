import { ApplyPortalClient } from "@/components/ApplyPortalClient";
import { Navbar } from "@/components/Navbar";
import { readSession, toSessionUser } from "@/lib/auth";
import { getPublicAgreementVersion, getPublicFactionName } from "@/lib/env";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Apply",
};

export default async function ApplyPage() {
  const session = await readSession();
  const user = session ? toSessionUser(session) : null;
  const factionName = getPublicFactionName();
  const agreementVersion = getPublicAgreementVersion();

  return (
    <>
      <Navbar factionName={factionName} user={user} />
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-10 sm:px-6 sm:py-12">
        <ApplyPortalClient
          initialUser={user}
          factionName={factionName}
          initialAgreementVersion={agreementVersion}
        />
      </main>
    </>
  );
}
