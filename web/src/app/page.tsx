import Link from "next/link";
import { ArrowRight } from "lucide-react";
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
    title: "Sign in with Discord",
    description:
      "Confirm your server membership through Discord OAuth2. No separate passwords.",
  },
  {
    title: "Complete the application",
    description:
      "Fill in the single-page character form (auto-saved as you type) and sign the CK Agreement.",
  },
  {
    title: "Track review status",
    description:
      "Follow pending decisions live. Approved members receive their faction role via the bot.",
  },
] as const;

const ANNOUNCEMENT_KIND_LABEL: Record<AnnouncementKind, { label: string; className: string }> = {
  NOTICE: { label: "Notice", className: "text-[#b4afa3]" },
  PROMOTION: { label: "Promotion", className: "text-[#a8b482]" },
  RULE_UPDATE: { label: "Rule Update", className: "text-[#d1b470]" },
  OPS: { label: "Operations", className: "text-[#d46a6a]" },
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

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-10 sm:px-6 sm:py-14">
        {errorInfo ? (
          <div
            role="alert"
            className="mb-8 border-l-2 border-[#9e3535] bg-[#181816] px-4 py-3 text-sm"
          >
            <p className="font-medium text-[#ece8df]">{errorInfo.title}</p>
            <p className="mt-0.5 text-xs leading-relaxed text-[#d46a6a]">{errorInfo.detail}</p>
          </div>
        ) : null}

        {/* Editorial Masthead */}
        <section>
          {hasBanner ? (
            <div className="mb-8 aspect-[16/7] max-h-72 w-full overflow-hidden rounded-[2px] border border-[#2c2b28] bg-[#181816] sm:aspect-[21/7]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={settings.banner_url!}
                alt={`${factionName} banner`}
                decoding="async"
                className="h-full w-full object-cover"
              />
            </div>
          ) : null}

          <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-[#2c2b28] pb-4">
            <h1 className="font-display text-4xl font-bold uppercase tracking-tight text-[#ece8df] sm:text-6xl">
              {factionName}
            </h1>
            <span
              className={`text-xs font-medium uppercase tracking-wide ${
                recruitmentOpen ? "text-[#a8b482]" : "text-[#d46a6a]"
              }`}
            >
              {recruitmentOpen ? "Recruitment Open" : "Recruitment Closed"}
            </span>
          </div>

          <p className="mt-5 max-w-2xl text-sm leading-relaxed text-[#b4afa3] sm:text-base">
            {settings.tagline ||
              "Submit your character application, sign in with Discord to verify server membership, and track staff review status in one place."}
          </p>

          <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-5">
            {user ? (
              user.hasFactionRole ? (
                <Link
                  href="/roles"
                  className="dossier-btn-primary min-h-[44px] px-5 text-sm"
                >
                  <span>Role Requests</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              ) : recruitmentOpen ? (
                <Link
                  href="/apply"
                  className="dossier-btn-primary min-h-[44px] px-5 text-sm"
                >
                  <span>Open Application</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              ) : (
                <Link
                  href="/apply"
                  className="inline-flex min-h-[44px] items-center justify-center rounded-[2px] border border-[#9e3535] px-5 text-sm font-semibold text-[#d46a6a] transition-colors hover:bg-[#181816]"
                >
                  Recruitment Closed — View Status
                </Link>
              )
            ) : recruitmentOpen ? (
              <a
                href="/api/auth/login?next=/apply"
                className="dossier-btn-primary min-h-[44px] px-5 text-sm"
              >
                <DiscordMark className="h-4 w-4" />
                <span>Sign in with Discord</span>
              </a>
            ) : (
              <a
                href="/api/auth/login?next=/roles"
                className="dossier-btn-primary min-h-[44px] px-5 text-sm"
              >
                <DiscordMark className="h-4 w-4" />
                <span>Sign in</span>
              </a>
            )}

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
              {!user && recruitmentOpen ? (
                <Link
                  href="/apply"
                  className="text-[#b4afa3] underline-offset-4 hover:text-[#ece8df] hover:underline"
                >
                  Application Form
                </Link>
              ) : null}
              <Link
                href="/rules"
                className="text-[#b4afa3] underline-offset-4 hover:text-[#ece8df] hover:underline"
              >
                Rules
              </Link>
              <Link
                href="/roster"
                className="text-[#b4afa3] underline-offset-4 hover:text-[#ece8df] hover:underline"
              >
                Roster
              </Link>
              {user?.isStaff ? (
                <Link
                  href="/staff"
                  className="text-[#d1b470] underline-offset-4 hover:underline"
                >
                  Staff Queue
                </Link>
              ) : null}
            </div>
          </div>

          <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-1 font-mono text-[11px] text-[#8f8a7f]">
            {!user?.hasFactionRole ? (
              <span>CK Agreement {agreementVersion}</span>
            ) : null}
            <span>Rules {formatAgreementVersion(settings.rules_version)}</span>
            <span>Discord OAuth2</span>
          </div>
        </section>

        {/* How it works — Open 3-column hairline strip */}
        <section
          aria-labelledby="how-it-works-heading"
          className="mt-14 border-t border-[#2c2b28] pt-8"
        >
          <h2
            id="how-it-works-heading"
            className="font-display text-2xl font-bold uppercase tracking-tight text-[#ece8df]"
          >
            How It Works
          </h2>
          <div className="mt-6 grid gap-8 md:grid-cols-3">
            {PROCESS_STEPS.map((step, index) => (
              <div key={step.title} className="space-y-1.5">
                <p className="font-mono text-xs text-[#8f8a7f]">Step {index + 1}</p>
                <h3 className="text-sm font-semibold text-[#ece8df]">{step.title}</h3>
                <p className="text-sm leading-relaxed text-[#b4afa3]">{step.description}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Latest News — Flat hairline-divided ledger */}
        {announcements.length > 0 ? (
          <section
            aria-labelledby="news-heading"
            className="mt-14 border-t border-[#2c2b28] pt-8"
          >
            <div className="flex items-baseline justify-between gap-4">
              <h2
                id="news-heading"
                className="font-display text-2xl font-bold uppercase tracking-tight text-[#ece8df]"
              >
                News
              </h2>
              {user?.isStaff ? (
                <Link
                  href="/staff/announcements"
                  className="text-xs text-[#d1b470] underline-offset-4 hover:underline"
                >
                  Manage
                </Link>
              ) : null}
            </div>

            <div className="mt-4 divide-y divide-[#2c2b28] border-y border-[#2c2b28]">
              {announcements.map((item) => {
                const kindMeta =
                  ANNOUNCEMENT_KIND_LABEL[item.kind] ?? ANNOUNCEMENT_KIND_LABEL.NOTICE;
                return (
                  <article key={item.id} className="py-5">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div className="flex flex-wrap items-baseline gap-2.5">
                        <h3 className="text-sm font-semibold text-[#ece8df]">{item.title}</h3>
                        {item.pinned ? (
                          <span className="text-[11px] font-medium uppercase tracking-wide text-[#d1b470]">
                            Pinned
                          </span>
                        ) : null}
                        <span
                          className={`text-[11px] font-medium uppercase tracking-wide ${kindMeta.className}`}
                        >
                          {kindMeta.label}
                        </span>
                      </div>
                      <TimestampText
                        iso={item.created_at}
                        mode="relative"
                        className="font-mono text-[11px] text-[#8f8a7f]"
                      />
                    </div>
                    <p className="mt-1.5 line-clamp-3 max-w-3xl whitespace-pre-wrap break-words text-sm leading-relaxed text-[#b4afa3]">
                      {item.body}
                    </p>
                  </article>
                );
              })}
            </div>
          </section>
        ) : null}

        {/* FAQ — Flat hairline-divided list */}
        {faqSections.length > 0 ? (
          <section
            aria-labelledby="faq-heading"
            className="mt-14 border-t border-[#2c2b28] pt-8"
          >
            <h2
              id="faq-heading"
              className="font-display text-2xl font-bold uppercase tracking-tight text-[#ece8df]"
            >
              FAQ
            </h2>
            <dl className="mt-4 divide-y divide-[#2c2b28] border-y border-[#2c2b28]">
              {faqSections.map((block, index) => (
                <div key={index} className="py-4">
                  <dd className="max-w-3xl whitespace-pre-wrap break-words text-sm leading-relaxed text-[#b4afa3]">
                    {block}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ) : null}
      </main>
    </>
  );
}
