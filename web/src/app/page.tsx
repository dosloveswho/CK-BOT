import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  FileSignature,
  ShieldCheck,
} from "lucide-react";
import { DiscordMark } from "@/components/DiscordMark";
import { Navbar } from "@/components/Navbar";
import { readSession, refreshSessionRoles, toSessionUser } from "@/lib/auth";
import { getPublicAgreementVersion, getPublicFactionName } from "@/lib/env";
import { formatAgreementVersion } from "@/lib/formatting";
import { getPortalSettings, isSafeHttpsUrl } from "@/lib/settings";

export const dynamic = "force-dynamic";

const OAUTH_ERROR_MESSAGES: Record<string, { title: string; detail: string }> = {
  invalid_state: {
    title: "Sign-in session expired",
    detail: "Your OAuth verification token was invalid or expired. Please try signing in again.",
  },
  oauth_denied: {
    title: "Sign-in cancelled",
    detail: "Discord authorization was cancelled before access could be granted.",
  },
  missing_code: {
    title: "Incomplete Discord response",
    detail: "No authorization code was returned by Discord. Please restart sign-in.",
  },
  discord_unavailable: {
    title: "Discord is temporarily unavailable",
    detail: "We could not reach Discord to verify your membership right now. Try again shortly.",
  },
  oauth_failed: {
    title: "Authentication failed",
    detail: "An unexpected error occurred while signing you in with Discord. Please try again.",
  },
  rate_limited: {
    title: "Too many sign-in attempts",
    detail: "Please wait a minute before attempting to sign in again.",
  },
};

const PROCESS_STEPS = [
  {
    index: "01",
    title: "Sign In",
    description:
      "Authenticate securely with Discord OAuth2 so we can verify your server membership without passwords.",
    icon: DiscordMark,
  },
  {
    index: "02",
    title: "Complete Dossier",
    description:
      "Fill out the single-page character dossier, auto-saved as you type, and sign the 6-clause CK Agreement.",
    icon: FileSignature,
  },
  {
    index: "03",
    title: "Track & Receive Role",
    description:
      "Monitor live review progress from pending to decision. Approved members are synced automatically by our bot.",
    icon: CheckCircle2,
  },
] as const;

export default async function LandingPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string | string[] }>;
}) {
  const [existingSession, resolvedParams, settings] = await Promise.all([
    readSession(),
    searchParams,
    getPortalSettings(),
  ]);
  let session = existingSession;
  if (session) {
    const refreshed = await refreshSessionRoles(session);
    if (refreshed.ok) {
      session = refreshed.session;
    }
  }
  const user = session ? toSessionUser(session) : null;
  const factionName = getPublicFactionName();
  const agreementVersion = formatAgreementVersion(getPublicAgreementVersion());

  const rawError = Array.isArray(resolvedParams.error)
    ? resolvedParams.error[0]
    : resolvedParams.error;
  const errorInfo = rawError ? OAUTH_ERROR_MESSAGES[rawError] : undefined;

  return (
    <>
      <Navbar factionName={factionName} user={user} />

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center px-4 py-14 sm:px-6 sm:py-20">
        {errorInfo ? (
          <div
            role="alert"
            className="mb-8 flex items-start gap-3 rounded-xl border border-[#d94f56]/35 bg-[#d94f56]/10 px-4 py-3.5 text-sm"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#e6787d]" aria-hidden="true" />
            <div className="min-w-0">
              <p className="font-medium text-[#f3f4f6]">{errorInfo.title}</p>
              <p className="mt-0.5 text-xs leading-relaxed text-[#e6a6a9]">{errorInfo.detail}</p>
            </div>
          </div>
        ) : null}

        <section className="relative overflow-hidden rounded-2xl border border-[#232732] bg-[#111318]/90 px-6 py-12 sm:px-10 sm:py-16">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-[#d99a2b]/[0.06] blur-3xl"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[#343b4a] to-transparent"
          />

          <div className="relative max-w-2xl">
            <div className="mb-5 flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-2 rounded-full border border-[#232732] bg-[#171a21] px-3 py-1 font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[#9aa3b2]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#d99a2b]" aria-hidden="true" />
                <span>Faction Recruitment Dossier</span>
              </div>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider ${
                  settings.recruitment_open
                    ? "border-[#34a874]/40 bg-[#34a874]/10 text-[#7fd1aa]"
                    : "border-[#d94f56]/40 bg-[#d94f56]/10 text-[#e6787d]"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${settings.recruitment_open ? "bg-[#34a874]" : "bg-[#d94f56]"}`}
                />
                {settings.recruitment_open ? "Recruitment Open" : "Recruitment Closed"}
              </span>
            </div>

            {isSafeHttpsUrl(settings.banner_url) ? (
              <div className="mb-6 overflow-hidden rounded-xl border border-[#232732]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={settings.banner_url!}
                  alt={`${factionName} banner`}
                  className="max-h-48 w-full object-cover"
                />
              </div>
            ) : null}

            <h1 className="text-3xl font-semibold tracking-tight text-[#f3f4f6] sm:text-5xl">
              {factionName}
            </h1>

            <p className="mt-4 max-w-xl text-sm leading-relaxed text-[#9aa3b2] sm:text-base">
              {settings.tagline ||
                "Submit your character dossier in one focused page, sign in with Discord OAuth2 to verify membership, and track staff review and role synchronization in real time."}
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              {user ? (
                <>
                  <Link
                    href={user.hasFactionRole ? "/roles" : "/apply"}
                    className="inline-flex items-center gap-2 rounded-lg border border-[#343b4a] bg-[#f3f4f6] px-5 py-2.5 text-sm font-semibold text-[#0a0b0e] transition-colors hover:bg-[#e5e7eb]"
                  >
                    <span>{user.hasFactionRole ? "Role & Promotion Request" : "Open Application"}</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                  {user.isStaff ? (
                    <Link
                      href="/staff"
                      className="inline-flex items-center gap-2 rounded-lg border border-[#232732] bg-[#171a21] px-5 py-2.5 text-sm font-medium text-[#f3f4f6] transition-colors hover:border-[#343b4a] hover:bg-[#1d212a]"
                    >
                      <ShieldCheck className="h-4 w-4 text-[#d99a2b]" aria-hidden="true" />
                      <span>Staff Queue</span>
                    </Link>
                  ) : null}
                </>
              ) : (
                <>
                  <a
                    href="/api/auth/login?next=/apply"
                    className="inline-flex items-center gap-2.5 rounded-lg border border-[#343b4a] bg-[#f3f4f6] px-5 py-2.5 text-sm font-semibold text-[#0a0b0e] transition-colors hover:bg-[#e5e7eb]"
                  >
                    <DiscordMark className="h-4 w-4" />
                    <span>Sign in with Discord</span>
                  </a>
                  <Link
                    href="/apply"
                    className="inline-flex items-center gap-2 rounded-lg border border-[#232732] bg-[#171a21] px-5 py-2.5 text-sm font-medium text-[#9aa3b2] transition-colors hover:border-[#343b4a] hover:text-[#f3f4f6]"
                  >
                    <span>View Portal</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                </>
              )}
            </div>

            <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-[#232732] pt-5 font-mono text-[11px] text-[#697282]">
              <span>CK AGREEMENT {agreementVersion.toUpperCase()}</span>
              <span aria-hidden="true" className="text-[#343b4a]">
                /
              </span>
              <span>DISCORD OAUTH2 VERIFIED</span>
              <span aria-hidden="true" className="text-[#343b4a]">
                /
              </span>
              <span>INSTANT STATUS TRACKING</span>
            </div>
          </div>
        </section>

        <section
          aria-label="Application process"
          className="mt-6 grid gap-4 md:grid-cols-3"
        >
          {PROCESS_STEPS.map((step) => {
            const Icon = step.icon;
            return (
              <div
                key={step.index}
                className="dossier-card-interactive flex flex-col justify-between p-6"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-medium tracking-wider text-[#697282]">
                      {step.index} / {step.title.toUpperCase()}
                    </span>
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#232732] bg-[#171a21] text-[#9aa3b2]">
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </span>
                  </div>
                  <h2 className="mt-4 text-base font-semibold text-[#f3f4f6]">
                    {step.title}
                  </h2>
                  <p className="mt-2 text-sm leading-relaxed text-[#9aa3b2]">
                    {step.description}
                  </p>
                </div>
              </div>
            );
          })}
        </section>

        {settings.faq_text?.trim() ? (
          <section className="dossier-card mt-6 p-6 sm:p-8">
            <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[#697282]">
              Briefing &amp; FAQ
            </p>
            <div className="mt-3 whitespace-pre-wrap break-words text-sm leading-relaxed text-[#c9d1df]">
              {settings.faq_text}
            </div>
          </section>
        ) : null}
      </main>
    </>
  );
}
