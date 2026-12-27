"use client";

import { useCallback, useEffect, useState } from "react";
import { ArrowRight, ExternalLink, Loader2, RefreshCw } from "lucide-react";
import { formatAgreementVersion, formatStaffActionLabel, roleColorToHex } from "@/lib/formatting";
import type { ApiErrorResponse, RolesMeResponse, SessionUser } from "@/lib/types";
import { DiscordMark } from "./DiscordMark";
import { InlineAlert } from "./InlineAlert";
import { SkeletonList } from "./SkeletonList";
import { StatusBadge } from "./StatusBadge";
import { TimestampText } from "./TimestampText";
import { useToast } from "./ToastProvider";

interface RoleRequestClientProps {
  initialUser: SessionUser | null;
  factionName: string;
}

const REASON_MIN = 5;
const REASON_MAX = 1000;

function getSafeInviteUrl(): string | null {
  const raw = process.env.NEXT_PUBLIC_DISCORD_INVITE_URL?.trim();
  return raw && raw.startsWith("https://") ? raw : null;
}

export function RoleRequestClient({ initialUser, factionName }: RoleRequestClientProps) {
  const { showToast } = useToast();
  const [user, setUser] = useState<SessionUser | null>(initialUser);
  const [data, setData] = useState<RolesMeResponse | null>(null);
  const [loading, setLoading] = useState(Boolean(initialUser));
  const [error, setError] = useState<string | null>(null);

  const [selectedRoleId, setSelectedRoleId] = useState("");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const inviteUrl = getSafeInviteUrl();

  const loadData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/roles/me", {
        cache: "no-store",
        credentials: "same-origin",
      });
      if (res.status === 401) {
        setUser(null);
        return;
      }
      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        setError(payload?.error || "Failed to load role information.");
        return;
      }
      const payload = (await res.json()) as RolesMeResponse;
      setData(payload);
    } catch {
      setError("Network error while loading role information.");
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (user) {
      void loadData();
    }
  }, [user, loadData]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const cleaned = reason.trim();
    if (!selectedRoleId) {
      setSubmitError("Select the role you want to request.");
      return;
    }
    if (cleaned.length < REASON_MIN) {
      setSubmitError(`Please provide at least ${REASON_MIN} characters explaining your request.`);
      return;
    }
    if (cleaned.length > REASON_MAX) {
      setSubmitError(`Reason must be at most ${REASON_MAX} characters.`);
      return;
    }

    setSubmitting(true);
    setSubmitError(null);

    try {
      const res = await fetch("/api/roles/request", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestedRoleId: selectedRoleId,
          reason: cleaned,
        }),
      });

      if (res.status === 401) {
        setUser(null);
        return;
      }

      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        const msg = payload?.error || "Could not submit your role request.";
        setSubmitError(msg);
        showToast(msg, "error");
        if (res.status === 409) {
          await loadData();
        }
        return;
      }

      setReason("");
      setSelectedRoleId("");
      showToast("Role request submitted. Staff have been notified.", "success");
      await loadData();
    } catch {
      const msg = "Network error while submitting your request.";
      setSubmitError(msg);
      showToast(msg, "error");
    } finally {
      setSubmitting(false);
    }
  };

  if (!user) {
    return (
      <section className="mx-auto max-w-md border-t border-b border-[#2c2b28] py-12 text-center">
        <h1 className="font-display text-3xl font-bold tracking-tight text-[#ece8df]">
          Sign in to request a role
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-[#b4afa3]">
          Sign in with Discord to view your {factionName} rank and request a promotion or role swap.
        </p>
        <a
          href="/api/auth/login?next=/roles"
          className="dossier-btn-primary mt-7 inline-flex min-h-[44px] items-center gap-2.5 px-6 py-2.5 text-sm font-semibold"
        >
          <DiscordMark className="h-4 w-4" />
          <span>Sign in with Discord</span>
        </a>
      </section>
    );
  }

  if (loading && !data) {
    return <SkeletonList rows={5} />;
  }

  if (error && !data) {
    return (
      <section className="mx-auto max-w-md border-t border-b border-[#2c2b28] py-12 text-center">
        <h1 className="font-display text-2xl font-bold text-[#ece8df]">Unable to load roles</h1>
        <p className="mt-2 text-sm text-[#b4afa3]">{error}</p>
        <button
          type="button"
          onClick={() => void loadData()}
          className="dossier-btn-primary mt-6 inline-flex min-h-[44px] items-center gap-2 px-5 py-2 text-xs font-semibold"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Retry</span>
        </button>
      </section>
    );
  }

  if (data && !data.isGuildMember) {
    return (
      <section className="mx-auto max-w-md space-y-4 border-l-2 border-[#c4a35a] py-2 pl-5">
        <h1 className="font-display text-2xl font-bold text-[#ece8df]">
          Join the Discord server first
        </h1>
        <p className="text-sm leading-relaxed text-[#b4afa3]">
          We couldn&apos;t find your account in the {factionName} Discord server. Join the server and
          refresh your status.
        </p>
        <div className="flex flex-wrap gap-3">
          {inviteUrl ? (
            <a
              href={inviteUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="dossier-btn-primary inline-flex min-h-[44px] items-center gap-2 px-5 py-2 text-xs font-semibold sm:min-h-[38px]"
            >
              <span>Join Discord</span>
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          ) : null}
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-[2px] border border-[#2c2b28] bg-[#181816] px-4 py-2 text-xs font-medium text-[#ece8df] hover:border-[#45433e] sm:min-h-[38px]"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>
      </section>
    );
  }

  const currentRoleIds = new Set((data?.currentRoles ?? []).map((r) => r.role_id));
  const cleanedReasonLen = reason.trim().length;

  return (
    <div className="space-y-8">
      <header className="flex flex-col gap-3 border-b border-[#2c2b28] pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-[#ece8df] sm:text-4xl">
            Role Request
          </h1>
          <p className="mt-1 text-sm text-[#b4afa3]">
            Approved changes replace your previous rank role on Discord.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadData()}
          disabled={loading}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[2px] border border-[#2c2b28] bg-[#181816] px-3.5 py-2 text-xs font-medium text-[#b4afa3] hover:border-[#45433e] hover:text-[#ece8df] disabled:opacity-50 sm:min-h-[36px]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
          <span>Refresh</span>
        </button>
      </header>

      {/* Current Role & My Dossier (open split row, zero nested cards) */}
      <section className="grid gap-6 border-b border-[#2c2b28] pb-6 sm:grid-cols-2">
        <div>
          <h2 className="text-xs font-medium text-[#8f8a7f]">Current Role</h2>
          <div className="mt-2.5 flex flex-wrap gap-3">
            {data && data.currentRoles.length > 0 ? (
              data.currentRoles.map((role) => (
                <span
                  key={role.role_id}
                  className="inline-flex items-center gap-2 text-sm font-medium text-[#ece8df]"
                >
                  <span
                    className="h-2 w-2 shrink-0 rounded-[1px]"
                    style={{ backgroundColor: roleColorToHex(role.color) }}
                    aria-hidden="true"
                  />
                  <span>{role.name}</span>
                </span>
              ))
            ) : (
              <span className="text-sm text-[#8f8a7f]">No faction rank assigned.</span>
            )}
          </div>
        </div>

        {data?.approvedDossier ? (
          <div className="sm:border-l sm:border-[#2c2b28] sm:pl-6">
            <h2 className="text-xs font-medium text-[#8f8a7f]">My Dossier</h2>
            <p className="mt-2 text-sm font-semibold text-[#ece8df]">
              {data.approvedDossier.characterName || user.username}
            </p>
            <p className="mt-1 font-mono text-xs text-[#b4afa3]">
              {data.approvedDossier.approvedAt ? (
                <>
                  Approved <TimestampText iso={data.approvedDossier.approvedAt} mode="datetime" />
                </>
              ) : (
                "Approved member"
              )}
            </p>
            {data.approvedDossier.agreementVersion ? (
              <p className="mt-0.5 font-mono text-[11px] text-[#8f8a7f]">
                CK Agreement {formatAgreementVersion(data.approvedDossier.agreementVersion)} signed
              </p>
            ) : null}
          </div>
        ) : null}
      </section>

      {/* Active Pending Request OR Submit Form */}
      {data?.activeRequest ? (
        <section className="space-y-5 border-l-2 border-[#c4a35a] pl-5 py-1">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="font-display text-2xl font-bold text-[#ece8df]">Pending Request</h2>
            <StatusBadge status="PENDING" />
          </div>

          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-[#b4afa3]">
              {data.activeRequest.current_role_name || "No rank"}
            </span>
            <ArrowRight className="h-3.5 w-3.5 text-[#8f8a7f]" aria-hidden="true" />
            <span className="font-semibold text-[#ece8df]">
              {data.activeRequest.requested_role_name}
            </span>
          </div>

          <div>
            <p className="text-xs font-medium text-[#8f8a7f]">Reason</p>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-[#ece8df]">
              {data.activeRequest.reason}
            </p>
          </div>

          <p className="font-mono text-xs text-[#8f8a7f]">
            Submitted <TimestampText iso={data.activeRequest.created_at} mode="relative" /> · You&apos;ll
            get a Discord DM after staff review it.
          </p>
        </section>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-6">
          <h2 className="font-display text-2xl font-bold text-[#ece8df]">New Request</h2>

          {!data || data.allowlistedRoles.length === 0 ? (
            <InlineAlert variant="warning">
              No roles are available to request right now. Check back once staff sync roles.
            </InlineAlert>
          ) : (
            <div
              className="grid gap-2 sm:grid-cols-2"
              role="radiogroup"
              aria-label="Requested role"
            >
              {data.allowlistedRoles.map((role) => {
                const isCurrent = currentRoleIds.has(role.role_id);
                const selected = selectedRoleId === role.role_id;
                return (
                  <button
                    key={role.role_id}
                    type="button"
                    role="radio"
                    disabled={isCurrent}
                    aria-checked={selected}
                    onClick={() => setSelectedRoleId(role.role_id)}
                    className={`flex min-h-[46px] items-center justify-between gap-2 rounded-[2px] border px-3.5 py-2.5 text-left transition-colors ${
                      isCurrent
                        ? "cursor-not-allowed border-[#2c2b28] bg-[#141412] text-[#8f8a7f] opacity-60"
                        : selected
                          ? "border-[#ece8df] bg-[#1e1e1b] text-[#ece8df]"
                          : "border-[#2c2b28] bg-[#181816] text-[#b4afa3] hover:border-[#45433e] hover:text-[#ece8df]"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <span
                        className="h-2 w-2 shrink-0 rounded-[1px]"
                        style={{ backgroundColor: roleColorToHex(role.color) }}
                        aria-hidden="true"
                      />
                      <span className="truncate text-sm font-medium">{role.name}</span>
                    </span>
                    {isCurrent ? (
                      <span className="shrink-0 font-mono text-[10px] uppercase text-[#8f8a7f]">
                        Current
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          )}

          <div>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="role-request-reason" className="text-xs font-medium text-[#ece8df]">
                Reason / Proof <span className="text-[#8f8a7f]">(min {REASON_MIN} chars)</span>
              </label>
              <span
                className={`font-mono text-[11px] tabular-nums ${
                  cleanedReasonLen > REASON_MAX
                    ? "text-[#d46a6a]"
                    : cleanedReasonLen > 0 && cleanedReasonLen < REASON_MIN
                      ? "text-[#d1b470]"
                      : cleanedReasonLen >= REASON_MIN
                        ? "text-[#a8b482]"
                        : "text-[#8f8a7f]"
                }`}
              >
                {cleanedReasonLen}/{REASON_MAX}
                {cleanedReasonLen > 0 && cleanedReasonLen < REASON_MIN ? ` (min ${REASON_MIN})` : ""}
              </span>
            </div>
            <textarea
              id="role-request-reason"
              rows={4}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                if (submitError) setSubmitError(null);
              }}
              maxLength={REASON_MAX}
              placeholder="Voucher name, completed scenes, promotion approval, or restoring a previous rank."
              className="dossier-input resize-y"
            />
          </div>

          {submitError ? <InlineAlert variant="error">{submitError}</InlineAlert> : null}

          <button
            type="submit"
            disabled={
              submitting ||
              !selectedRoleId ||
              cleanedReasonLen < REASON_MIN ||
              !data ||
              data.allowlistedRoles.length === 0
            }
            className="dossier-btn-primary inline-flex min-h-[44px] w-full items-center justify-center gap-2 px-6 py-2.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-45 sm:w-auto"
          >
            {submitting ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : null}
            <span>Submit Request</span>
          </button>
        </form>
      )}

      {/* Rank History */}
      {data?.rankHistory && data.rankHistory.length > 0 ? (
        <section className="border-t border-[#2c2b28] pt-6">
          <h2 className="font-display text-2xl font-bold text-[#ece8df]">Rank History</h2>
          <ol className="mt-3 divide-y divide-[#2c2b28] border-t border-b border-[#2c2b28]">
            {data.rankHistory.map((item) => {
              const roleName =
                typeof item.metadata?.role_name === "string" ? item.metadata.role_name : null;
              return (
                <li
                  key={item.id}
                  className="flex flex-wrap items-start justify-between gap-2 py-3 text-xs"
                >
                  <div>
                    <span className="font-medium text-[#ece8df]">
                      {formatStaffActionLabel(item.action)}
                    </span>
                    {roleName ? (
                      <span className="ml-2 font-mono text-[#d1b470]">{roleName}</span>
                    ) : null}
                    {item.reason ? <p className="mt-0.5 text-[#b4afa3]">{item.reason}</p> : null}
                  </div>
                  <TimestampText
                    iso={item.created_at}
                    mode="datetime"
                    className="font-mono text-[11px] text-[#8f8a7f]"
                  />
                </li>
              );
            })}
          </ol>
        </section>
      ) : null}

      {/* Past Requests */}
      {data && data.pastRequests.length > 0 ? (
        <section className="border-t border-[#2c2b28] pt-6">
          <h2 className="font-display text-2xl font-bold text-[#ece8df]">Past Requests</h2>
          <div className="mt-3 divide-y divide-[#2c2b28] border-t border-b border-[#2c2b28]">
            {data.pastRequests.map((req) => (
              <div
                key={req.id}
                className="flex flex-wrap items-start justify-between gap-3 py-3.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="text-sm font-medium text-[#ece8df]">
                      {req.current_role_name ? `${req.current_role_name} → ` : ""}
                      {req.requested_role_name}
                    </span>
                    <StatusBadge status={req.status} />
                  </div>
                  {req.review_note ? (
                    <p className="mt-1 whitespace-pre-wrap break-words text-xs text-[#b4afa3]">
                      <span className="font-medium text-[#ece8df]">Note: </span>
                      {req.review_note}
                    </p>
                  ) : null}
                </div>
                <TimestampText
                  iso={req.reviewed_at || req.created_at}
                  mode="datetime"
                  className="shrink-0 font-mono text-[11px] text-[#8f8a7f]"
                />
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
