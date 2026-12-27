import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  FileSignature,
  Lock,
  Megaphone,
  Pin,
  ShieldCheck,
} from "lucide-react";
import { DiscordMark } from "@/components/DiscordMark";
import { Navbar } from "@/components/Navbar";
import { TimestampText } from "@/components/TimestampText";
import { isRoleCacheStale, readSession, refreshSessionRoles, toSessionUser } from "@/lib/auth";
import { getPublicAgreementVersion, getPublicFactionName } from "@/lib/env";
import { formatAgreementVersion } from "@/lib/formatting";
import { getPortalSettings, isSafeHttpsUrl } from "@/lib/settings";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { AnnouncementKind, AnnouncementPublicRow } from "@/lib/types";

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

const ANNOUNCEMENT_KIND_META: Record<AnnouncementKind, { label: string; className: string }> = {
  NOTICE: { label: "Notice", className: "border-[#343b4a] bg-[#171a21] text-[#c9d1df]" },
  PROMOTION: { label: "Promotion", className: "border-[#34a874]/35 bg-[#34a874]/10 text-[#7fd1aa]" },
  RULE_UPDATE: { label: "Rule Update", className: "border-[#d99a2b]/35 bg-[#d99a2b]/10 text-[#e7b455]" },
  OPS: { label: "Operations", className: "border-[#b43b40]/50 bg-[#b43b40]/15 text-[#f0a5a8]" },
};

async function fetchLatestAnnouncements(): Promise<AnnouncementPublicRow[]> {
  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("announcements")
      .select("id,title,body,kind,pinned,discord_posted,created_at")
      .order("pinned", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(5);
    if (error || !Array.isArray(data)) return [];
    return data as AnnouncementPublicRow[];
  } catch {
    return [];
  }
}

export default async function LandingPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string | string[] }>;
}) {
  const [existingSession, resolvedParams, settings, announcements] = await Promise.all([
    readSession(),
    searchParams,
    getPortalSettings(),
    fetchLatestAnnouncements(),
  ]);

  let session = existingSession;
  if (session && isRoleCacheStale(session)) {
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

  const faqSections = (settings.faq_text ?? "")
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0);

  const recruitmentOpen = settings.recruitment_open;
  const hasBanner = isSafeHttpsUrl(settings.banner_url);

  return (
    <>
      <Navbar factionName={factionName} user={user} />

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center px-4 py-10 sm:px-6 sm:py-16">
        {errorInfo ? (
          <div
            role="alert"
            className="mb-6 flex items-start gap-3 rounded-xl border border-[#b43b40]/50 bg-[#b43b40]/12 px-4 py-3.5 text-sm"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#e6787d]" aria-hidden="true" />
            <div className="min-w-0">
              <p className="font-medium text-[#f3f4f6]">{errorInfo.title}</p>
              <p className="mt-0.5 text-xs leading-relaxed text-[#f3c4c6]">{errorInfo.detail}</p>
            </div>
          </div>
        ) : null}

        <section className="relative overflow-hidden rounded-2xl border border-[#232732] bg-[#111318]/92">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-[#d99a2b]/[0.06] blur-3xl"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 z-10 h-px bg-gradient-to-r from-transparent via-[#343b4a] to-transparent"
          />

          {hasBanner ? (
            <div className="relative aspect-[16/7] max-h-72 w-full overflow-hidden border-b border-[#232732] bg-[#0a0b0e] sm:aspect-[21/7]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={settings.banner_url!}
                alt={`${factionName} banner`}
                decoding="async"
                className="h-full w-full object-cover"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#111318] via-[#111318]/20 to-transparent"
              />
            </div>
          ) : null}

          <div className="relative grid gap-8 p-6 sm:p-10 lg:grid-cols-12 lg:items-center lg:gap-10">
            <div className="lg:col-span-8">
              <div className="mb-5 flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center gap-2 rounded-full border border-[#232732] bg-[#171a21] px-3 py-1 font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[#9aa3b2]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#d99a2b]" aria-hidden="true" />
                  <span>Faction Recruitment Dossier</span>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider ${
                    recruitmentOpen
                      ? "border-[#34a874]/40 bg-[#34a874]/10 text-[#7fd1aa]"
                      : "border-[#b43b40]/50 bg-[#b43b40]/15 text-[#f0a5a8]"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      recruitmentOpen ? "bg-[#34a874]" : "bg-[#d94f56]"
                    }`}
                    aria-hidden="true"
                  />
                  {recruitmentOpen ? "Recruitment Open" : "Recruitment Closed"}
                </span>
              </div>

              <h1 className="text-3xl font-semibold tracking-tight text-[#f3f4f6] sm:text-5xl">
                {factionName}
              </h1>

              <p className="mt-4 max-w-xl text-sm leading-relaxed text-[#9aa3b2] sm:text-base">
                {settings.tagline ||
                  "Submit your character dossier in one focused page, sign in with Discord OAuth2 to verify membership, and track staff review and role synchronization in real time."}
              </p>

              <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
                {user ? (
                  user.hasFactionRole ? (
                    <Link
                      href="/roles"
                      className="dossier-btn-primary min-h-[44px] px-5 py-2.5 text-sm"
                    >
                      <span>Role &amp; Promotion Request</span>
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </Link>
                  ) : recruitmentOpen ? (
                    <Link
                      href="/apply"
                      className="dossier-btn-primary min-h-[44px] px-5 py-2.5 text-sm"
                    >
                      <span>Open Application</span>
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </Link>
                  ) : (
                    <Link
                      href="/apply"
                      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-[#b43b40]/50 bg-[#b43b40]/15 px-5 py-2.5 text-sm font-semibold text-[#f3c4c6] transition-colors hover:bg-[#b43b40]/25"
                    >
                      <Lock className="h-4 w-4" aria-hidden="true" />
                      <span>Recruitment Closed — View Status</span>
                    </Link>
                  )
                ) : recruitmentOpen ? (
                  <>
                    <a
                      href="/api/auth/login?next=/apply"
                      className="dossier-btn-primary min-h-[44px] px-5 py-2.5 text-sm"
                    >
                      <DiscordMark className="h-4 w-4" />
                      <span>Sign in with Discord</span>
                    </a>
                    <Link
                      href="/apply"
                      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-[#232732] bg-[#171a21] px-5 py-2.5 text-sm font-medium text-[#9aa3b2] transition-colors hover:border-[#343b4a] hover:text-[#f3f4f6]"
                    >
                      <span>View Portal</span>
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </Link>
                  </>
                ) : (
                  <>
                    <a
                      href="/api/auth/login?next=/roles"
                      className="dossier-btn-primary min-h-[44px] px-5 py-2.5 text-sm"
                    >
                      <DiscordMark className="h-4 w-4" />
                      <span>Sign in (Members &amp; Staff)</span>
                    </a>
                    <span className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-[#b43b40]/45 bg-[#b43b40]/12 px-4 py-2.5 text-xs font-medium text-[#f0a5a8]">
                      <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Applications Paused</span>
                    </span>
                  </>
                )}

                {user?.isStaff ? (
                  <Link
                    href="/staff"
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-[#232732] bg-[#171a21] px-5 py-2.5 text-sm font-medium text-[#f3f4f6] transition-colors hover:border-[#343b4a] hover:bg-[#1c2029]"
                  >
                    <ShieldCheck className="h-4 w-4 text-[#d99a2b]" aria-hidden="true" />
                    <span>Staff Queue</span>
                  </Link>
                ) : null}
              </div>
            </div>

            {/* Right Dossier Quick Links & Metadata Panel */}
            <aside className="rounded-xl border border-[#232732] bg-[#14171f]/90 p-5 lg:col-span-4">
              <p className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-[#858e9e]">
                Portal Directory
              </p>
              <dl className="mt-3.5 space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-2 border-b border-[#232732]/80 pb-2.5">
                  <dt className="text-[#9aa3b2]">Status</dt>
                  <dd
                    className={`font-mono font-semibold ${
                      recruitmentOpen ? "text-[#7fd1aa]" : "text-[#f0a5a8]"
                    }`}
                  >
                    {recruitmentOpen ? "OPEN" : "CLOSED"}
                  </dd>
                </div>
                {!user?.hasFactionRole ? (
                  <div className="flex items-center justify-between gap-2 border-b border-[#232732]/80 pb-2.5">
                    <dt className="text-[#9aa3b2]">CK Agreement</dt>
                    <dd className="font-mono text-[#f3f4f6]">{agreementVersion.toUpperCase()}</dd>
                  </div>
                ) : null}
                <div className="flex items-center justify-between gap-2 border-b border-[#232732]/80 pb-2.5">
                  <dt className="text-[#9aa3b2]">Verification</dt>
                  <dd className="font-mono text-[#f3f4f6]">Discord OAuth2</dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[#9aa3b2]">Rules Version</dt>
                  <dd className="font-mono text-[#f3f4f6]">
                    {formatAgreementVersion(settings.rules_version).toUpperCase()}
                  </dd>
                </div>
              </dl>

              <div className="mt-5 grid grid-cols-2 gap-2">
                <Link
                  href="/rules"
                  className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-[#232732] bg-[#171a21] px-3 text-xs font-medium text-[#c9d1df] transition-colors hover:border-[#343b4a] hover:text-[#f3f4f6]"
                >
                  Read Rules
                </Link>
                <Link
                  href="/roster"
                  className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-[#232732] bg-[#171a21] px-3 text-xs font-medium text-[#c9d1df] transition-colors hover:border-[#343b4a] hover:text-[#f3f4f6]"
                >
                  View Roster
                </Link>
              </div>
            </aside>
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
                className="dossier-card flex flex-col justify-between p-6"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-medium tracking-wider text-[#858e9e]">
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

        {announcements.length > 0 ? (
          <section
            aria-labelledby="latest-news-heading"
            className="dossier-card mt-6 p-6 sm:p-8"
          >
            <div className="flex items-center justify-between gap-3 border-b border-[#232732] pb-4">
              <div>
                <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[#858e9e]">
                  Broadcasts &amp; Updates
                </p>
                <h2
                  id="latest-news-heading"
                  className="mt-1 flex items-center gap-2 text-lg font-semibold text-[#f3f4f6]"
                >
                  <Megaphone className="h-4 w-4 text-[#d99a2b]" aria-hidden="true" />
                  <span>Latest News</span>
                </h2>
              </div>
              {user?.isStaff ? (
                <Link
                  href="/staff/announcements"
                  className="text-xs font-medium text-[#e7b455] hover:underline"
                >
                  Manage →
                </Link>
              ) : null}
            </div>

            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              {announcements.map((item) => {
                const kindMeta =
                  ANNOUNCEMENT_KIND_META[item.kind] ?? ANNOUNCEMENT_KIND_META.NOTICE;
                return (
                  <article
                    key={item.id}
                    className="rounded-lg border border-[#232732] bg-[#171a21]/70 p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {item.pinned ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-[#d99a2b]/40 bg-[#d99a2b]/12 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#e7b455]">
                            <Pin className="h-2.5 w-2.5" aria-hidden="true" />
                            <span>Pinned</span>
                          </span>
                        ) : null}
                        <span
                          className={`inline-flex rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium ${kindMeta.className}`}
                        >
                          {kindMeta.label}
                        </span>
                      </div>
                      <TimestampText
                        iso={item.created_at}
                        mode="relative"
                        className="font-mono text-[11px] text-[#858e9e]"
                      />
                    </div>
                    <h3 className="mt-2.5 text-sm font-semibold text-[#f3f4f6]">
                      {item.title}
                    </h3>
                    <p className="mt-1.5 line-clamp-3 whitespace-pre-wrap break-words text-xs leading-relaxed text-[#c9d1df]">
                      {item.body}
                    </p>
                  </article>
                );
              })}
            </div>
          </section>
        ) : null}

        {faqSections.length > 0 ? (
          <section
            aria-labelledby="briefing-faq-heading"
            className="dossier-card mt-6 p-6 sm:p-8"
          >
            <div className="border-b border-[#232732] pb-4">
              <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[#858e9e]">
                Briefing &amp; Information
              </p>
              <h2
                id="briefing-faq-heading"
                className="mt-1 text-lg font-semibold text-[#f3f4f6]"
              >
                Frequently Asked Questions
              </h2>
            </div>

            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              {faqSections.map((block, index) => (
                <div
                  key={index}
                  className="rounded-lg border border-[#232732] bg-[#171a21]/70 p-4"
                >
                  <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-[#c9d1df]">
                    {block}
                  </p>
                </div>
              ))}
            </div>
          </section>
        ) : null}
      </main>
    </>
  );
}
