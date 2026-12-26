"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertCircle, BookOpen, CheckCircle2, Loader2 } from "lucide-react";
import { formatAgreementVersion } from "@/lib/formatting";
import type { ApiErrorResponse, RulesMeResponse, SessionUser } from "@/lib/types";
import { DiscordMark } from "./DiscordMark";
import { TimestampText } from "./TimestampText";

interface RulesClientProps {
  initialUser: SessionUser | null;
  factionName: string;
}

export function RulesClient({ initialUser, factionName }: RulesClientProps) {
  const [user] = useState<SessionUser | null>(initialUser);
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
      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        setError(payload?.error || "Could not acknowledge rules.");
        return;
      }
      await loadRules();
    } catch {
      setError("Network error while acknowledging rules.");
    } finally {
      setAcknowledging(false);
    }
  };

  return (
    <div className="space-y-6">
      <header>
        <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[#697282]">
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
          <p className="mt-1.5 font-mono text-[11px] text-[#697282]">
            {data.acknowledgedCount} member(s) acknowledged this version
          </p>
        ) : null}
      </header>

      {error ? (
        <div className="flex items-start gap-2 rounded-lg border border-[#d94f56]/35 bg-[#d94f56]/10 px-4 py-3 text-xs text-[#e6787d]">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      {loading && !data ? (
        <div className="dossier-card flex items-center justify-center gap-2 py-12 text-sm text-[#9aa3b2]">
          <Loader2 className="h-4 w-4 animate-spin text-[#d99a2b]" />
          <span>Loading faction rules…</span>
        </div>
      ) : (
        <section className="dossier-card p-6 sm:p-8">
          <div className="mb-4 flex items-center gap-2 border-b border-[#232732] pb-3">
            <BookOpen className="h-4 w-4 text-[#d99a2b]" />
            <h2 className="text-base font-semibold text-[#f3f4f6]">Rules Document</h2>
          </div>
          {data?.rulesBody?.trim() ? (
            <div className="whitespace-pre-wrap break-words text-sm leading-relaxed text-[#d1d6e0]">
              {data.rulesBody}
            </div>
          ) : (
            <p className="text-sm text-[#9aa3b2]">
              No rules text has been published yet. Staff can edit and version the rules under{" "}
              <span className="font-mono text-[#f3f4f6]">Staff → Settings</span>.
            </p>
          )}

          <div className="mt-8 border-t border-[#232732] pt-5">
            {!user ? (
              <a
                href="/api/auth/login?next=/rules"
                className="inline-flex items-center gap-2 rounded-lg border border-[#343b4a] bg-[#f3f4f6] px-4 py-2 text-xs font-semibold text-[#0a0b0e] hover:bg-white"
              >
                <DiscordMark className="h-4 w-4" />
                <span>Sign in with Discord to Acknowledge</span>
              </a>
            ) : data?.acknowledged ? (
              <div className="inline-flex items-center gap-2 rounded-lg border border-[#34a874]/35 bg-[#34a874]/10 px-4 py-2 text-xs font-medium text-[#7fd1aa]">
                <CheckCircle2 className="h-4 w-4" />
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
                onClick={handleAcknowledge}
                disabled={acknowledging}
                className="inline-flex items-center gap-2 rounded-lg border border-[#d99a2b] bg-[#d99a2b] px-4 py-2 text-xs font-semibold text-[#0a0b0e] hover:bg-[#e5a83c] disabled:opacity-50"
              >
                {acknowledging ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                <span>Acknowledge Rules {data ? formatAgreementVersion(data.rulesVersion) : ""}</span>
              </button>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
