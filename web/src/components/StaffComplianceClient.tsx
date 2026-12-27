"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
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
          <div className="flex flex-wrap items-baseline gap-3">
            <h1 className="font-display text-3xl font-bold tracking-[0.02em] text-[#ece8df] sm:text-4xl">
              Rules Compliance
            </h1>
            {data ? (
              <span className="font-mono text-xs text-[#8f8a7f]">
                {formatAgreementVersion(data.rulesVersion)}
              </span>
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => void loadCompliance(true)}
            disabled={refreshing || loading}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-[2px] border border-[#2c2b28] bg-[#181816] px-3.5 py-2 text-xs font-medium text-[#b4afa3] transition-colors hover:border-[#45433e] hover:text-[#ece8df] disabled:opacity-50 sm:min-h-[36px]"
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
                <p className="text-xs font-medium text-[#8f8a7f]">Acknowledged members</p>
                <p className="mt-1 font-mono text-2xl font-semibold text-[#ece8df]">
                  {acked}{" "}
                  <span className="text-base font-normal text-[#8f8a7f]">/ {total}</span>
                </p>
              </div>
              <div className="text-right font-mono">
                <p className="text-xl font-semibold text-[#a8b482]">{pct}%</p>
                <p className="text-[11px] text-[#8f8a7f]">{pending.length} pending</p>
              </div>
            </div>

            <div
              role="progressbar"
              aria-valuenow={pct}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Rules acknowledgment progress"
              className="h-2 w-full overflow-hidden rounded-[1px] border border-[#2c2b28] bg-[#141412]"
            >
              <div
                className="h-full rounded-[1px] bg-[#8d9968] transition-all duration-300"
                style={{ width: `${pct}%` }}
              />
            </div>

            {pending.length > 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#2c2b28] pt-4">
                <p className="text-xs text-[#8f8a7f]">
                  Members reminded within the last 24 hours are skipped automatically (max 200 per batch).
                </p>
                {confirmRemindAll ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-[#d1b470]">
                      Send DM to {pending.length} pending member{pending.length === 1 ? "" : "s"}?
                    </span>
                    <button
                      type="button"
                      onClick={() => setConfirmRemindAll(false)}
                      disabled={remindingAll}
                      className="inline-flex min-h-[44px] items-center rounded-[2px] border border-[#2c2b28] bg-transparent px-3 text-xs font-medium text-[#b4afa3] transition-colors hover:border-[#45433e] hover:text-[#ece8df] sm:min-h-[34px]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => void sendReminder({ all: true })}
                      disabled={remindingAll}
                      className="dossier-btn-primary min-h-[44px] px-3.5 text-xs sm:min-h-[34px]"
                    >
                      {remindingAll ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : null}
                      <span>Confirm Remind All</span>
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmRemindAll(true)}
                    className="dossier-btn-primary min-h-[44px] px-4 text-xs sm:min-h-[36px]"
                  >
                    <span>Remind All ({pending.length})</span>
                  </button>
                )}
              </div>
            ) : null}
          </section>

          {pending.length === 0 ? (
            <section className="dossier-card px-6 py-14 text-center">
              <h2 className="font-display text-xl font-semibold text-[#a8b482]">Full Compliance</h2>
              <p className="mx-auto mt-1.5 max-w-sm text-sm text-[#8f8a7f]">
                Every synced faction member has acknowledged the current rules version.
              </p>
            </section>
          ) : (
            <section className="dossier-card divide-y divide-[#2c2b28]">
              {pending.map((member) => {
                const isBusy = Boolean(busyByUser[member.user_id]);
                return (
                  <article
                    key={member.user_id}
                    className="flex flex-col gap-3 p-4 transition-colors hover:bg-[#1e1e1b] sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <UserAvatar src={member.avatarUrl} alt={member.displayName} size={36} />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-sm font-semibold text-[#ece8df]">
                            {member.displayName}
                          </span>
                          {member.highest_role_name ? (
                            <span className="text-xs text-[#b4afa3]">
                              {member.highest_role_name}
                            </span>
                          ) : null}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-[#8f8a7f]">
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
                      className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-[2px] border border-[#45433e] bg-transparent px-3.5 text-xs font-medium text-[#ece8df] transition-colors hover:bg-[#1e1e1b] disabled:opacity-50 sm:min-h-[34px]"
                    >
                      {isBusy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : null}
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
