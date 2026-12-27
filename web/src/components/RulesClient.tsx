"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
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

export function RulesClient({ initialUser }: RulesClientProps) {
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
    <div className="space-y-8">
      <header className="border-b border-[#2c2b28] pb-4">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h1 className="font-display text-3xl font-bold uppercase tracking-tight text-[#ece8df] sm:text-4xl">
            Rules
          </h1>
          {data ? (
            <span className="font-mono text-xs text-[#d1b470]">
              {formatAgreementVersion(data.rulesVersion)} · {data.acknowledgedCount} acknowledged
            </span>
          ) : null}
        </div>
      </header>

      {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}

      {loading && !data ? (
        <SkeletonList rows={5} />
      ) : (
        <article className="space-y-8">
          {data?.rulesBody?.trim() ? (
            <div className="max-w-3xl whitespace-pre-wrap break-words text-sm leading-7 text-[#ece8df]">
              {data.rulesBody}
            </div>
          ) : (
            <div className="space-y-3 border-b border-[#2c2b28] pb-6 text-sm text-[#b4afa3]">
              <p>No rules text has been published yet.</p>
              {user?.isStaff ? (
                <Link
                  href="/staff/settings"
                  className="inline-block text-xs text-[#d1b470] underline-offset-4 hover:underline"
                >
                  Edit rules in Settings
                </Link>
              ) : null}
            </div>
          )}

          <div className="border-t border-[#2c2b28] pt-6">
            {!user ? (
              <a
                href="/api/auth/login?next=/rules"
                className="dossier-btn-primary min-h-[44px] w-full px-5 text-sm sm:w-auto sm:text-xs"
              >
                <DiscordMark className="h-4 w-4" />
                <span>Sign in with Discord to Acknowledge</span>
              </a>
            ) : data?.acknowledged ? (
              <p className="text-sm font-medium text-[#a8b482]">
                Acknowledged {formatAgreementVersion(data.rulesVersion)}
                {data.acknowledgedAt ? (
                  <span className="ml-2 font-mono text-xs font-normal text-[#8f8a7f]">
                    <TimestampText iso={data.acknowledgedAt} mode="datetime" />
                  </span>
                ) : null}
              </p>
            ) : (
              <button
                type="button"
                onClick={() => void handleAcknowledge()}
                disabled={acknowledging || !data?.rulesBody?.trim()}
                className="dossier-btn-primary min-h-[44px] w-full px-5 text-sm sm:w-auto sm:text-xs"
              >
                {acknowledging ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : null}
                <span>
                  Acknowledge Rules {data ? formatAgreementVersion(data.rulesVersion) : ""}
                </span>
              </button>
            )}
          </div>
        </article>
      )}
    </div>
  );
}
