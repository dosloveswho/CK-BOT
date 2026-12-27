"use client";

import { useCallback, useEffect, useState } from "react";
import { BellRing, CheckCircle2, Loader2, RefreshCw } from "lucide-react";
import { formatAgreementVersion } from "@/lib/formatting";
import type {
  ApiErrorResponse,
  RulesComplianceResponse,
  RulesRemindResponse,
  SessionUser,
} from "@/lib/types";
import { CopyIdButton } from "./CopyIdButton";
import { InlineAlert } from "./InlineAlert";
import { SkeletonList } from "./SkeletonList";
import { StaffAuthGate } from "./StaffAuthGate";
import { StaffTabs } from "./StaffTabs";
import { TimestampText } from "./TimestampText";
import { useToast } from "./ToastProvider";
import { UserAvatar } from "./UserAvatar";

export function StaffComplianceClient({ initialUser }: { initialUser: SessionUser | null }) {
  const { showToast } = useToast();
  const [user, setUser] = useState<SessionUser | null>(initialUser);
  const [data, setData] = useState<RulesComplianceResponse | null>(null);
  const [loading, setLoading] = useState(Boolean(initialUser));
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState<string | null>(null);

  const [busyByUser, setBusyByUser] = useState<Record<string, boolean>>({});
  const [remindingAll, setRemindingAll] = useState(false);
  const [confirmRemindAll, setConfirmRemindAll] = useState(false);

  const loadCompliance = useCallback(
    async (silent = false) => {
      if (!user) return;
      if (silent) setRefreshing(true);
      else setLoading(true);
      setError(null);
      setForbidden(null);

      try {
        const res = await fetch("/api/staff/rules-compliance", {
          cache: "no-store",
          credentials: "same-origin",
        });
        if (res.status === 401) {
          setUser(null);
          return;
        }
        if (res.status === 403) {
          const p = (await res.json().catch(() => null)) as ApiErrorResponse | null;
          setForbidden(p?.error || "Staff role required.");
          return;
        }
        if (!res.ok) {
          const p = (await res.json().catch(() => null)) as ApiErrorResponse | null;
          const msg = p?.error || "Failed to load rules compliance.";
          setError(msg);
          if (silent) showToast(msg, "error");
          return;
        }
        setData((await res.json()) as RulesComplianceResponse);
      } catch {
        const msg = "Network error while loading compliance.";
        setError(msg);
        if (silent) showToast(msg, "error");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [user, showToast],
  );

  useEffect(() => {
    if (user) void loadCompliance();
  }, [user, loadCompliance]);

  const sendReminder = async (body: { userIds?: string[]; all?: boolean }) => {
    const targetUserId = body.userIds?.[0];
    if (body.all) {
      setRemindingAll(true);
    } else if (targetUserId) {
      setBusyByUser((prev) => ({ ...prev, [targetUserId]: true }));
    }

    try {
      const res = await fetch("/api/staff/rules-compliance/remind", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (res.status === 401) {
        setUser(null);
        return;
      }
      if (!res.ok) {
        const p = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        showToast(p?.error || "Failed to queue rules reminder.", "error");
        return;
      }
      const result = (await res.json()) as RulesRemindResponse;
      setConfirmRemindAll(false);
      showToast(
        `Queued ${result.queued} reminder DM${result.queued === 1 ? "" : "s"}${
          result.skippedRecent > 0
            ? ` (${result.skippedRecent} skipped — reminded within 24h)`
            : ""
        }.`,
        "success",
      );
      await loadCompliance(true);
    } catch {
      showToast("Network error while sending reminder.", "error");
    } finally {
      if (body.all) {
        setRemindingAll(false);
      } else if (targetUserId) {
        setBusyByUser((prev) => ({ ...prev, [targetUserId]: false }));
      }
    }
  };

  if (!user) {
    return <StaffAuthGate mode="signin" nextPath="/staff/compliance" />;
  }
  if (forbidden) {
    return <StaffAuthGate mode="forbidden" nextPath="/staff/compliance" message={forbidden} />;
  }

  const total = data?.totalMembers ?? 0;
  const acked = data?.acknowledgedCount ?? 0;
  const pending = data?.pending ?? [];
  const pct = total > 0 ? Math.min(100, Math.round((acked / total) * 100)) : 0;

  return (
    <div className="space-y-6">
      <header className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[#858e9e]">
              Administration · Rules{" "}
              {data ? formatAgreementVersion(data.rulesVersion) : ""}
            </p>
            <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-[#f3f4f6] sm:text-3xl">
              Rules Compliance
            </h1>
          </div>
          <button
            type="button"
            onClick={() => void loadCompliance(true)}
            disabled={refreshing || loading}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[#232732] bg-[#111318] px-3.5 py-2 text-xs font-medium text-[#9aa3b2] transition-colors hover:border-[#343b4a] hover:text-[#f3f4f6] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>
        <StaffTabs active="compliance" />
      </header>

      {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}

      {loading && !data ? (
        <SkeletonList rows={5} />
      ) : (
        <>
          <section className="dossier-card space-y-4 p-5 sm:p-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="font-mono text-[11px] uppercase tracking-wider text-[#858e9e]">
                  Acknowledged Members
                </p>
                <p className="mt-1 font-mono text-2xl font-semibold text-[#f3f4f6]">
                  {acked}{" "}
                  <span className="text-base font-normal text-[#858e9e]">/ {total}</span>
                </p>
              </div>
              <div className="text-right font-mono">
                <p className="text-xl font-semibold text-[#7fd1aa]">{pct}%</p>
                <p className="text-[11px] text-[#858e9e]">{pending.length} pending</p>
              </div>
            </div>

            <div
              role="progressbar"
              aria-valuenow={pct}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Rules acknowledgment progress"
              className="h-2.5 w-full overflow-hidden rounded-full border border-[#232732] bg-[#171a21]"
            >
              <div
                className="h-full rounded-full bg-[#34a874] transition-all duration-300"
                style={{ width: `${pct}%` }}
              />
            </div>

            {pending.length > 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#232732] pt-4">
                <p className="text-xs text-[#9aa3b2]">
                  Members reminded within the last 24 hours are automatically skipped (max 200 per batch).
                </p>
                {confirmRemindAll ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-[#e7b455]">
                      Send DM to {pending.length} pending member{pending.length === 1 ? "" : "s"}?
                    </span>
                    <button
                      type="button"
                      onClick={() => setConfirmRemindAll(false)}
                      disabled={remindingAll}
                      className="inline-flex min-h-[40px] items-center rounded-lg border border-[#232732] bg-[#171a21] px-3 text-xs font-medium text-[#9aa3b2] hover:text-[#f3f4f6] sm:min-h-[34px]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => void sendReminder({ all: true })}
                      disabled={remindingAll}
                      className="dossier-btn-primary min-h-[40px] px-3.5 text-xs sm:min-h-[34px]"
                    >
                      {remindingAll ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <BellRing className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>Confirm Remind All</span>
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmRemindAll(true)}
                    className="dossier-btn-primary min-h-[42px] px-4 text-xs sm:min-h-[36px]"
                  >
                    <BellRing className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Remind All ({pending.length})</span>
                  </button>
                )}
              </div>
            ) : null}
          </section>

          {pending.length === 0 ? (
            <section className="dossier-card flex flex-col items-center justify-center px-6 py-14 text-center">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#34a874]/35 bg-[#34a874]/10 text-[#59c191]">
                <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
              </div>
              <h2 className="mt-4 text-base font-semibold text-[#f3f4f6]">Full Compliance</h2>
              <p className="mt-1 max-w-sm text-sm text-[#9aa3b2]">
                Every synced faction member has acknowledged the current rules version.
              </p>
            </section>
          ) : (
            <section className="dossier-card divide-y divide-[#232732]">
              {pending.map((member) => {
                const isBusy = Boolean(busyByUser[member.user_id]);
                return (
                  <article
                    key={member.user_id}
                    className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <UserAvatar src={member.avatarUrl} alt={member.displayName} size={36} />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-sm font-semibold text-[#f3f4f6]">
                            {member.displayName}
                          </span>
                          {member.highest_role_name ? (
                            <span className="rounded-full border border-[#343b4a] bg-[#171a21] px-2 py-0.5 text-[11px] text-[#c9d1df]">
                              {member.highest_role_name}
                            </span>
                          ) : null}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-[#858e9e]">
                          <span>@{member.username}</span>
                          <CopyIdButton value={member.user_id} label="ID" />
                          <span>
                            {member.last_reminded_at ? (
                              <>
                                Reminded{" "}
                                <TimestampText iso={member.last_reminded_at} mode="relative" />
                              </>
                            ) : (
                              "Never reminded"
                            )}
                          </span>
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={isBusy || remindingAll}
                      onClick={() => void sendReminder({ userIds: [member.user_id] })}
                      className="inline-flex min-h-[42px] shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[#343b4a] bg-[#171a21] px-3.5 text-xs font-medium text-[#f3f4f6] transition-colors hover:bg-[#1c2029] disabled:opacity-50 sm:min-h-[34px]"
                    >
                      {isBusy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <BellRing className="h-3.5 w-3.5 text-[#d99a2b]" aria-hidden="true" />
                      )}
                      <span>Remind</span>
                    </button>
                  </article>
                );
              })}
            </section>
          )}
        </>
      )}
    </div>
  );
}
