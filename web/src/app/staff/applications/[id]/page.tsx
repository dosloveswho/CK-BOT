import { Navbar } from "@/components/Navbar";
import { StaffDetailClient } from "@/components/StaffDetailClient";
import { readSession, toSessionUser } from "@/lib/auth";
import { getPublicFactionName } from "@/lib/env";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Application Dossier",
};

export default async function StaffApplicationDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const [{ id }, session] = await Promise.all([params, readSession()]);
  const user = session ? toSessionUser(session) : null;
  const factionName = getPublicFactionName();

  return (
    <>
      <Navbar factionName={factionName} user={user} />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 sm:py-10">
        <StaffDetailClient applicationId={id} initialUser={user} />
      </main>
    </>
  );
}
