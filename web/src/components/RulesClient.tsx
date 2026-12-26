"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { BookOpen, CheckCircle2, Loader2 } from "lucide-react";
import { formatAgreementVersion } from "@/lib/formatting";
import type { ApiErrorResponse, RulesMeResponse, SessionUser } from "@/lib/types";
import { DiscordMark } from "./DiscordMark";
import { InlineAlert } from "./InlineAlert";
import { SkeletonList } from "./SkeletonList";
import { TimestampText } from "./TimestampText";
import { useToast } from "./ToastProvider";

interface RulesClientProps {
  initialUser: SessionUser | null;
  factionName: string;
}

export function RulesClient({ initialUser, factionName }: RulesClientProps) {
  const { showToast } = useToast();
  const [user, setUser] = useState<SessionUser | null>(initialUser);
  const [data, setData] = useState<RulesMeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [acknowledging, setAcknowledging] = useState(false);

  const loadRules = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/rules", { cache: "no-store", credentials: "same-origin" });
      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        setError(payload?.error || "Failed to load rules.");
        return;
      }
      setData((await res.json()) as RulesMeResponse);
    } catch {
      setError("Network error while loading rules.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRules();
  }, [loadRules]);

  const handleAcknowledge = async () => {
    setAcknowledging(true);
    setError(null);
    try {
      const res = await fetch("/api/rules/acknowledge", {
        method: "POST",
        credentials: "same-origin",
      });
      if (res.status === 401) {
        setUser(null);
        showToast("Your session expired. Please sign in with Discord to acknowledge rules.", "error");
        return;
      }
      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        const msg = payload?.error || "Could not acknowledge rules.";
        setError(msg);
        showToast(msg, "error");
        return;
      }
      showToast(
        `Rules ${data ? formatAgreementVersion(data.rulesVersion) : ""} acknowledged.`,
        "success",
      );
      await loadRules();
    } catch {
      const msg = "Network error while acknowledging rules.";
      setError(msg);
      showToast(msg, "error");
    } finally {
      setAcknowledging(false);
    }
  };

  return (
    <div className="space-y-6">
      <header>
        <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[#858e9e]">
          {factionName} · Guidelines
        </p>
        <div className="mt-1.5 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight text-[#f3f4f6] sm:text-3xl">
            Faction Rules &amp; Code
          </h1>
          {data ? (
            <span className="rounded-full border border-[#d99a2b]/40 bg-[#d99a2b]/10 px-2.5 py-0.5 font-mono text-xs font-medium text-[#e7b455]">
              {formatAgreementVersion(data.rulesVersion)}
            </span>
          ) : null}
        </div>
        {data ? (
          <p className="mt-1.5 font-mono text-[11px] text-[#858e9e]">
            {data.acknowledgedCount} member(s) acknowledged this version
          </p>
        ) : null}
      </header>

      {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}

      {loading && !data ? (
        <SkeletonList rows={5} />
      ) : (
        <section className="dossier-card p-6 sm:p-8">
          <div className="mb-4 flex items-center gap-2 border-b border-[#232732] pb-3">
            <BookOpen className="h-4 w-4 text-[#d99a2b]" aria-hidden="true" />
            <h2 className="text-base font-semibold text-[#f3f4f6]">Rules Document</h2>
          </div>

          {data?.rulesBody?.trim() ? (
            <div className="whitespace-pre-wrap break-words text-sm leading-relaxed text-[#c9d1df]">
              {data.rulesBody}
            </div>
          ) : (
            <div className="rounded-lg border border-[#232732] bg-[#171a21]/60 p-5 text-sm text-[#9aa3b2]">
              <p>No rules text has been published yet.</p>
              {user?.isStaff ? (
                <Link
                  href="/staff/settings"
                  className="mt-3 inline-flex min-h-[40px] items-center rounded-lg border border-[#343b4a] bg-[#111318] px-3.5 text-xs font-medium text-[#f3f4f6] transition-colors hover:bg-[#1c2029]"
                >
                  Edit Rules in Staff Settings
                </Link>
              ) : null}
            </div>
          )}

          <div className="mt-8 border-t border-[#232732] pt-5">
            {!user ? (
              <a
                href="/api/auth/login?next=/rules"
                className="dossier-btn-primary min-h-[44px] w-full px-5 py-2.5 text-sm sm:w-auto sm:text-xs"
              >
                <DiscordMark className="h-4 w-4" />
                <span>Sign in with Discord to Acknowledge</span>
              </a>
            ) : data?.acknowledged ? (
              <div className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#34a874]/35 bg-[#34a874]/10 px-4 py-2 text-xs font-medium text-[#7fd1aa]">
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Acknowledged {formatAgreementVersion(data.rulesVersion)}{" "}
                  {data.acknowledgedAt ? (
                    <>
                      (<TimestampText iso={data.acknowledgedAt} mode="datetime" />)
                    </>
                  ) : null}
                </span>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => void handleAcknowledge()}
                disabled={acknowledging || !data?.rulesBody?.trim()}
                className="dossier-btn-primary min-h-[44px] w-full px-5 py-2.5 text-sm sm:w-auto sm:text-xs"
              >
                {acknowledging ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                )}
                <span>
                  Acknowledge Rules {data ? formatAgreementVersion(data.rulesVersion) : ""}
                </span>
              </button>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
