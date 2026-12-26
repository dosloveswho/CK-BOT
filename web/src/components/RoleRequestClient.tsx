"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  Clock,
  ExternalLink,
  Loader2,
  RefreshCw,
  Shield,
  Sparkles,
} from "lucide-react";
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
      showToast("Role request submitted! Staff have been notified in Discord.", "success");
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
      <section className="dossier-card mx-auto max-w-lg p-8 text-center">
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-[#232732] bg-[#171a21] text-[#d99a2b]">
          <Shield className="h-6 w-6" aria-hidden="true" />
        </span>
        <h1 className="mt-5 text-xl font-semibold text-[#f3f4f6]">Sign in to Request a Role</h1>
        <p className="mt-2 text-sm leading-relaxed text-[#9aa3b2]">
          Authenticate with Discord to view your current {factionName} rank and submit a promotion or
          role request.
        </p>
        <a
          href="/api/auth/login?next=/roles"
          className="mt-6 inline-flex min-h-[44px] items-center gap-2.5 rounded-lg border border-[#343b4a] bg-[#f3f4f6] px-5 py-2.5 text-sm font-semibold text-[#0a0b0e] transition-colors hover:bg-[#e5e7eb]"
        >
          <DiscordMark className="h-4 w-4" />
          <span>Sign in with Discord</span>
        </a>
      </section>
    );
  }

  if (loading && !data) {
    return (
      <div className="dossier-card p-6">
        <SkeletonList rows={5} />
      </div>
    );
  }

  if (error && !data) {
    return (
      <section className="dossier-card mx-auto max-w-lg p-8 text-center">
        <AlertCircle className="mx-auto h-8 w-8 text-[#d94f56]" aria-hidden="true" />
        <h1 className="mt-3 text-lg font-semibold text-[#f3f4f6]">Unable to Load Roles</h1>
        <p className="mt-2 text-sm text-[#9aa3b2]">{error}</p>
        <button
          type="button"
          onClick={() => void loadData()}
          className="mt-5 inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#343b4a] bg-[#f3f4f6] px-4 py-2 text-xs font-semibold text-[#0a0b0e] hover:bg-[#e5e7eb]"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Retry</span>
        </button>
      </section>
    );
  }

  if (data && !data.isGuildMember) {
    return (
      <section className="dossier-card mx-auto max-w-lg p-8 text-center">
        <AlertTriangle className="mx-auto h-8 w-8 text-[#d99a2b]" aria-hidden="true" />
        <h1 className="mt-3 text-lg font-semibold text-[#f3f4f6]">Join the Discord Server First</h1>
        <p className="mt-2 text-sm leading-relaxed text-[#9aa3b2]">
          We couldn&apos;t find your account in the {factionName} Discord server. Join the server and
          refresh your status below.
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-3">
          {inviteUrl ? (
            <a
              href={inviteUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#343b4a] bg-[#f3f4f6] px-4 py-2 text-xs font-semibold text-[#0a0b0e] hover:bg-[#e5e7eb]"
            >
              <span>Join Discord</span>
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          ) : null}
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#343b4a] bg-[#171a21] px-4 py-2 text-xs font-medium text-[#f3f4f6] hover:bg-[#1e222b]"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Refresh Status</span>
          </button>
        </div>
      </section>
    );
  }

  const currentRoleIds = new Set((data?.currentRoles ?? []).map((r) => r.role_id));
  const cleanedReasonLen = reason.trim().length;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[#858e9e]">
            {factionName} · Ranks
          </p>
          <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-[#f3f4f6] sm:text-3xl">
            Role &amp; Promotion Request
          </h1>
          <p className="mt-1.5 text-sm text-[#9aa3b2]">
            Approved changes automatically replace your previous rank role on Discord.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadData()}
          disabled={loading}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#232732] bg-[#111318] px-3.5 py-2 text-xs font-medium text-[#9aa3b2] hover:border-[#343b4a] hover:text-[#f3f4f6] disabled:opacity-50 sm:min-h-0"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
          <span>Refresh</span>
        </button>
      </header>

      {/* Current Roles & My Dossier */}
      <section className="dossier-card space-y-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-[#858e9e]">
              Your Current Faction Role(s)
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {data && data.currentRoles.length > 0 ? (
                data.currentRoles.map((role) => (
                  <span
                    key={role.role_id}
                    className="inline-flex items-center gap-2 rounded-full border border-[#343b4a] bg-[#171a21] px-3 py-1 text-xs font-medium text-[#f3f4f6]"
                  >
                    <span
                      className="h-2.5 w-2.5 rounded-full ring-1 ring-white/15"
                      style={{ backgroundColor: roleColorToHex(role.color) }}
                    />
                    <span>{role.name}</span>
                  </span>
                ))
              ) : (
                <span className="text-xs text-[#9aa3b2]">No faction rank role currently assigned.</span>
              )}
            </div>
          </div>

          {data?.approvedDossier ? (
            <div className="rounded-lg border border-[#232732] bg-[#171a21] px-4 py-3 text-xs">
              <p className="font-mono text-[10px] uppercase tracking-wider text-[#858e9e]">My Dossier</p>
              <p className="mt-1 font-semibold text-[#f3f4f6]">
                {data.approvedDossier.characterName || user.username}
              </p>
              <p className="mt-0.5 font-mono text-[11px] text-[#9aa3b2]">
                {data.approvedDossier.approvedAt ? (
                  <>
                    Member since <TimestampText iso={data.approvedDossier.approvedAt} mode="datetime" />
                  </>
                ) : (
                  "Approved Member"
                )}
              </p>
              {data.approvedDossier.agreementVersion ? (
                <p className="mt-0.5 font-mono text-[10px] text-[#858e9e]">
                  CK Agreement {formatAgreementVersion(data.approvedDossier.agreementVersion)} signed
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      </section>

      {/* Active Pending Request OR Submit Form */}
      {data?.activeRequest ? (
        <section className="dossier-card p-6 sm:p-7">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#232732] pb-4">
            <div className="flex items-center gap-2.5">
              <Clock className="h-4 w-4 text-[#d99a2b]" aria-hidden="true" />
              <h2 className="text-base font-semibold text-[#f3f4f6]">Pending Role Request</h2>
            </div>
            <StatusBadge status="PENDING" />
          </div>

          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <div className="rounded-lg border border-[#232732] bg-[#171a21] p-4">
              <p className="font-mono text-[10px] uppercase tracking-wider text-[#858e9e]">From</p>
              <p className="mt-1 text-sm font-medium text-[#f3f4f6]">
                {data.activeRequest.current_role_name || "No rank role"}
              </p>
            </div>
            <div className="rounded-lg border border-[#d99a2b]/35 bg-[#d99a2b]/10 p-4">
              <p className="font-mono text-[10px] uppercase tracking-wider text-[#e7b455]">
                Requested Role
              </p>
              <p className="mt-1 text-sm font-semibold text-[#f3f4f6]">
                {data.activeRequest.requested_role_name}
              </p>
            </div>
          </div>

          <div className="mt-4 rounded-lg border border-[#232732] bg-[#171a21] p-4">
            <p className="font-mono text-[10px] uppercase tracking-wider text-[#858e9e]">
              Reason / Proof
            </p>
            <p className="mt-1.5 whitespace-pre-wrap break-words text-sm leading-relaxed text-[#f3f4f6]">
              {data.activeRequest.reason}
            </p>
          </div>

          <p className="mt-4 font-mono text-[11px] text-[#858e9e]">
            Submitted <TimestampText iso={data.activeRequest.created_at} mode="relative" /> · You&apos;ll
            receive a Discord DM once staff review your request.
          </p>
        </section>
      ) : (
        <form onSubmit={handleSubmit} className="dossier-card space-y-5 p-6 sm:p-7">
          <div className="border-b border-[#232732] pb-3.5">
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#858e9e]">
              New Request
            </p>
            <h2 className="mt-1 text-base font-semibold text-[#f3f4f6]">Choose a Rank Role</h2>
          </div>

          {!data || data.allowlistedRoles.length === 0 ? (
            <InlineAlert variant="warning">
              No roles are currently available for request. Check back once staff sync faction roles.
            </InlineAlert>
          ) : (
            <div className="grid gap-2.5 sm:grid-cols-2" role="radiogroup" aria-label="Requested role">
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
                    className={`flex min-h-[48px] items-center justify-between gap-2 rounded-lg border px-3.5 py-3 text-left transition-colors ${
                      isCurrent
                        ? "cursor-not-allowed border-[#232732] bg-[#111318] text-[#858e9e] opacity-65"
                        : selected
                          ? "border-[#f3f4f6]/60 bg-[#f3f4f6]/10 text-[#f3f4f6]"
                          : "border-[#232732] bg-[#171a21] text-[#9aa3b2] hover:border-[#343b4a] hover:text-[#f3f4f6]"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-white/15"
                        style={{ backgroundColor: roleColorToHex(role.color) }}
                      />
                      <span className="truncate text-sm font-medium">{role.name}</span>
                    </span>
                    {isCurrent ? (
                      <span className="shrink-0 rounded border border-[#343b4a] px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider">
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
              <label htmlFor="role-request-reason" className="text-xs font-medium text-[#f3f4f6]">
                Reason / Proof <span className="text-[#858e9e]">(min {REASON_MIN} chars)</span>
              </label>
              <span
                className={`font-mono text-[11px] tabular-nums ${
                  cleanedReasonLen > REASON_MAX
                    ? "text-[#e6787d]"
                    : cleanedReasonLen > 0 && cleanedReasonLen < REASON_MIN
                      ? "text-[#e7b455]"
                      : cleanedReasonLen >= REASON_MIN
                        ? "text-[#59c191]"
                        : "text-[#858e9e]"
                }`}
              >
                {cleanedReasonLen} / {REASON_MAX}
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
              placeholder="Explain why you're requesting this rank/role (e.g., voucher name, completed scenes, promotion approval, or restoring an existing rank)."
              className="dossier-input resize-y text-base sm:text-sm"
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
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-[#343b4a] bg-[#f3f4f6] px-5 py-2.5 text-sm font-semibold text-[#0a0b0e] transition-colors hover:bg-[#e5e7eb] disabled:cursor-not-allowed disabled:opacity-45"
          >
            {submitting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Sparkles className="h-4 w-4" aria-hidden="true" />
            )}
            <span>Submit Role Request</span>
          </button>
        </form>
      )}

      {/* Rank History */}
      {data?.rankHistory && data.rankHistory.length > 0 ? (
        <section className="dossier-card p-6">
          <h2 className="mb-4 border-b border-[#232732] pb-3 text-base font-semibold text-[#f3f4f6]">
            Rank History
          </h2>
          <ol className="space-y-2.5">
            {data.rankHistory.map((item) => {
              const roleName =
                typeof item.metadata?.role_name === "string" ? item.metadata.role_name : null;
              return (
                <li
                  key={item.id}
                  className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-[#232732] bg-[#171a21]/60 px-4 py-2.5 text-xs"
                >
                  <div>
                    <span className="font-semibold text-[#f3f4f6]">
                      {formatStaffActionLabel(item.action)}
                    </span>
                    {roleName ? (
                      <span className="ml-2 font-mono text-[#e7b455]">{roleName}</span>
                    ) : null}
                    {item.reason ? <p className="mt-0.5 text-[#9aa3b2]">{item.reason}</p> : null}
                  </div>
                  <TimestampText
                    iso={item.created_at}
                    mode="datetime"
                    className="font-mono text-[11px] text-[#858e9e]"
                  />
                </li>
              );
            })}
          </ol>
        </section>
      ) : null}

      {/* Past Requests */}
      {data && data.pastRequests.length > 0 ? (
        <section className="dossier-card p-6">
          <h2 className="mb-4 border-b border-[#232732] pb-3 text-base font-semibold text-[#f3f4f6]">
            Past Role Requests
          </h2>
          <div className="space-y-2.5">
            {data.pastRequests.map((req) => (
              <div
                key={req.id}
                className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-[#232732] bg-[#171a21]/60 px-4 py-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-[#f3f4f6]">
                      {req.current_role_name ? `${req.current_role_name} → ` : ""}
                      {req.requested_role_name}
                    </span>
                    <StatusBadge status={req.status} />
                  </div>
                  {req.review_note ? (
                    <p className="mt-1 whitespace-pre-wrap break-words text-xs text-[#9aa3b2]">
                      <span className="font-medium text-[#f3f4f6]">Staff Note: </span>
                      {req.review_note}
                    </p>
                  ) : null}
                </div>
                <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] text-[#858e9e]">
                  <TimestampText iso={req.reviewed_at || req.created_at} mode="datetime" />
                  <ArrowUpRight className="h-3 w-3 opacity-50" aria-hidden="true" />
                </span>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
