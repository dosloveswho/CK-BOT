"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Loader2, RefreshCw, RotateCcw } from "lucide-react";
import {
  formatAgreementVersion,
  formatJobTypeLabel,
  formatStaffActionLabel,
  roleColorToHex,
} from "@/lib/formatting";
import type {
  ApiErrorResponse,
  BotJobRow,
  SessionUser,
  StaffActionRow,
  StaffApplicationDetailResponse,
  StaffNoteResponse,
} from "@/lib/types";
import { APPLICATION_FIELD_LIMITS, normalizeForCompare, normalizeInput } from "@/lib/validation";
import { BotSyncBadge } from "./BotSyncBadge";
import { ConfirmReasonModal } from "./ConfirmReasonModal";
import { CopyIdButton } from "./CopyIdButton";
import { InlineAlert } from "./InlineAlert";
import { SkeletonList } from "./SkeletonList";
import { StaffAuthGate } from "./StaffAuthGate";
import { StatusBadge } from "./StatusBadge";
import { TimestampText } from "./TimestampText";
import { useToast } from "./ToastProvider";

interface StaffDetailClientProps {
  applicationId: string;
  initialUser: SessionUser | null;
}

const POLL_INTERVAL_MS = 4000;

function shortId(id: string): string {
  return id.slice(0, 8).toUpperCase();
}

function extractRoleMetadata(action: StaffActionRow): string | null {
  const meta = action.metadata;
  if (!meta || typeof meta !== "object") return null;
  const roleName =
    typeof meta.role_name === "string"
      ? meta.role_name
      : typeof meta.roleName === "string"
        ? meta.roleName
        : null;
  const roleId =
    typeof meta.assigned_role_id === "string"
      ? meta.assigned_role_id
      : typeof meta.assignedRoleId === "string"
        ? meta.assignedRoleId
        : typeof meta.role_id === "string"
          ? meta.role_id
          : typeof meta.new_role_id === "string"
            ? meta.new_role_id
            : typeof meta.roleId === "string"
              ? meta.roleId
              : null;
  if (roleName && roleId) return `${roleName} (${roleId})`;
  return roleName || roleId || null;
}

function notifyBadgeRefresh(): void {
  window.dispatchEvent(new Event("ck-badge-refresh"));
}

export function StaffDetailClient({ applicationId, initialUser }: StaffDetailClientProps) {
  const { showToast } = useToast();
  const [user, setUser] = useState<SessionUser | null>(initialUser);
  const [data, setData] = useState<StaffApplicationDetailResponse | null>(null);
  const [loading, setLoading] = useState(Boolean(initialUser));
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forbiddenMessage, setForbiddenMessage] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);

  // Empty default on Approve role selection — prevents accidental wrong-rank grants.
  const [selectedRoleId, setSelectedRoleId] = useState<string>("");
  const [promoteRoleId, setPromoteRoleId] = useState<string>("");
  const [promoteReason, setPromoteReason] = useState<string>("");

  const [actionBusy, setActionBusy] = useState<
    null | "approve" | "reject" | "ck" | "interview" | "promote"
  >(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [modalVariant, setModalVariant] = useState<null | "reject" | "ck">(null);
  const [modalError, setModalError] = useState<string | null>(null);

  const [retryingJobId, setRetryingJobId] = useState<string | null>(null);
  const [retryError, setRetryError] = useState<string | null>(null);

  const [noteBody, setNoteBody] = useState("");
  const [noteSubmitting, setNoteSubmitting] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const fetchDetail = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!user) return;
      if (options?.silent) setRefreshing(true);
      else setLoading(true);
      if (!options?.silent) {
        setError(null);
        setForbiddenMessage(null);
        setNotFound(false);
      }

      try {
        const res = await fetch(`/api/staff/applications/${encodeURIComponent(applicationId)}`, {
          cache: "no-store",
          credentials: "same-origin",
        });

        if (!mountedRef.current) return;

        if (res.status === 401) {
          setUser(null);
          return;
        }
        if (res.status === 403) {
          const payload = (await res.json().catch(() => null)) as ApiErrorResponse | null;
          setForbiddenMessage(
            payload?.error || "You do not have the required staff role to view this application.",
          );
          setData(null);
          return;
        }
        if (res.status === 404) {
          setNotFound(true);
          setData(null);
          return;
        }
        if (!res.ok) {
          const payload = (await res.json().catch(() => null)) as ApiErrorResponse | null;
          if (!options?.silent) {
            setError(payload?.error || "Failed to load application.");
          }
          return;
        }

        const payload = (await res.json()) as StaffApplicationDetailResponse;
        setData(payload);
        setSelectedRoleId((prev) =>
          prev && payload.allowlistedRoles.some((r) => r.role_id === prev) ? prev : "",
        );
      } catch {
        if (!options?.silent && mountedRef.current) {
          setError("Network error while loading this application.");
        }
      } finally {
        if (mountedRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [user, applicationId],
  );

  useEffect(() => {
    if (user) {
      void fetchDetail({ silent: false });
    }
  }, [user, fetchDetail]);

  const hasActiveJobs = useMemo(() => {
    if (!data) return false;
    return data.botJobs.some((job) => job.status === "PENDING" || job.status === "PROCESSING");
  }, [data]);

  // Auto-poll every 4s only while tab is visible and jobs are active.
  useEffect(() => {
    if (!user || !hasActiveJobs) return;
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void fetchDetail({ silent: true });
      }
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(interval);
  }, [user, hasActiveJobs, fetchDetail]);

  const activeInterviewJob = useMemo(() => {
    if (!data) return null;
    return (
      data.botJobs.find(
        (job) =>
          job.job_type === "OPEN_INTERVIEW" &&
          (job.status === "PENDING" || job.status === "PROCESSING"),
      ) ?? null
    );
  }, [data]);

  const assignedRole = useMemo(() => {
    if (!data?.application.assigned_role_id) return null;
    return (
      data.allowlistedRoles.find((r) => r.role_id === data.application.assigned_role_id) ?? null
    );
  }, [data]);

  const handleApprove = async () => {
    if (!data || !selectedRoleId || !data.application.agreement_accepted || actionBusy) return;
    setActionBusy("approve");
    setActionError(null);

    try {
      const res = await fetch(
        `/api/staff/applications/${encodeURIComponent(applicationId)}/approve`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ roleId: selectedRoleId }),
        },
      );

      if (res.status === 401) {
        setUser(null);
        return;
      }

      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        const msg = payload?.error || "Could not approve application.";
        setActionError(msg);
        showToast(msg, "error");
        return;
      }

      showToast("Application approved. Role sync queued.", "success");
      notifyBadgeRefresh();
      await fetchDetail({ silent: true });
    } catch {
      const msg = "Network error while approving application.";
      setActionError(msg);
      showToast(msg, "error");
    } finally {
      setActionBusy(null);
    }
  };

  const handleConfirmReason = async (reason: string) => {
    if (!modalVariant || actionBusy) return;
    const mode = modalVariant;
    setActionBusy(mode);
    setModalError(null);
    setActionError(null);

    try {
      const res = await fetch(
        `/api/staff/applications/${encodeURIComponent(applicationId)}/${mode}`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason }),
        },
      );

      if (res.status === 401) {
        setModalVariant(null);
        setUser(null);
        return;
      }

      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        setModalError(
          payload?.error ||
            (mode === "ck" ? "Failed to record CK." : "Failed to reject application."),
        );
        return;
      }

      setModalVariant(null);
      showToast(
        mode === "ck" ? "Character Kill recorded." : "Application rejected.",
        "success",
      );
      notifyBadgeRefresh();
      await fetchDetail({ silent: true });
    } catch {
      setModalError("Network error while submitting decision.");
    } finally {
      setActionBusy(null);
    }
  };

  const handlePromote = async () => {
    if (!promoteRoleId || actionBusy) return;
    setActionBusy("promote");
    setActionError(null);

    try {
      const res = await fetch(
        `/api/staff/applications/${encodeURIComponent(applicationId)}/promote`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            roleId: promoteRoleId,
            reason: promoteReason.trim() || null,
          }),
        },
      );

      if (res.status === 401) {
        setUser(null);
        return;
      }

      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        const msg = payload?.error || "Could not update member role.";
        setActionError(msg);
        showToast(msg, "error");
        return;
      }

      setPromoteRoleId("");
      setPromoteReason("");
      showToast("Rank change queued.", "success");
      await fetchDetail({ silent: true });
    } catch {
      const msg = "Network error while updating role.";
      setActionError(msg);
      showToast(msg, "error");
    } finally {
      setActionBusy(null);
    }
  };

  const handleOpenInterview = async () => {
    if (actionBusy) return;
    setActionBusy("interview");
    setActionError(null);

    try {
      const res = await fetch(
        `/api/staff/applications/${encodeURIComponent(applicationId)}/interview`,
        {
          method: "POST",
          credentials: "same-origin",
        },
      );

      if (res.status === 401) {
        setUser(null);
        return;
      }

      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        const msg = payload?.error || "Could not queue interview thread.";
        setActionError(msg);
        showToast(msg, "error");
        return;
      }

      showToast("Interview thread queued.", "success");
      await fetchDetail({ silent: true });
    } catch {
      const msg = "Network error while queuing interview thread.";
      setActionError(msg);
      showToast(msg, "error");
    } finally {
      setActionBusy(null);
    }
  };

  const handleRetryJob = async (jobId: string) => {
    if (retryingJobId) return;
    setRetryingJobId(jobId);
    setRetryError(null);

    try {
      const res = await fetch(`/api/staff/jobs/${encodeURIComponent(jobId)}/retry`, {
        method: "POST",
        credentials: "same-origin",
      });

      if (res.status === 401) {
        setUser(null);
        return;
      }

      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        const msg = payload?.error || "Could not retry this job.";
        setRetryError(msg);
        showToast(msg, "error");
        return;
      }

      showToast("Job re-queued.", "info");
      await fetchDetail({ silent: true });
    } catch {
      const msg = "Network error while retrying job.";
      setRetryError(msg);
      showToast(msg, "error");
    } finally {
      setRetryingJobId(null);
    }
  };

  const submitNote = async () => {
    const cleaned = normalizeInput(noteBody, { allowNewlines: true });
    if (cleaned.length < APPLICATION_FIELD_LIMITS.noteBody.min) {
      setNoteError("Note cannot be empty.");
      return;
    }
    if (cleaned.length > APPLICATION_FIELD_LIMITS.noteBody.max) {
      setNoteError(`Note must be at most ${APPLICATION_FIELD_LIMITS.noteBody.max} characters.`);
      return;
    }

    setNoteSubmitting(true);
    setNoteError(null);
    try {
      const res = await fetch(
        `/api/staff/applications/${encodeURIComponent(applicationId)}/notes`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ body: cleaned }),
        },
      );

      if (res.status === 401) {
        setUser(null);
        return;
      }

      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        const msg = payload?.error || "Failed to save note.";
        setNoteError(msg);
        showToast(msg, "error");
        return;
      }

      const payload = (await res.json()) as StaffNoteResponse;
      setNoteBody("");
      setData((prev) =>
        prev
          ? {
              ...prev,
              staffNotes: [...prev.staffNotes, payload.note],
            }
          : prev,
      );
      showToast("Note added.", "success");
    } catch {
      const msg = "Network error while saving note.";
      setNoteError(msg);
      showToast(msg, "error");
    } finally {
      setNoteSubmitting(false);
    }
  };

  const handleAddNote = async (event: React.FormEvent) => {
    event.preventDefault();
    await submitNote();
  };

  if (!user) {
    return (
      <StaffAuthGate
        mode="signin"
        nextPath={`/staff/applications/${applicationId}`}
      />
    );
  }

  if (forbiddenMessage) {
    return (
      <StaffAuthGate
        mode="forbidden"
        nextPath={`/staff/applications/${applicationId}`}
        message={forbiddenMessage}
      />
    );
  }

  if (notFound) {
    return (
      <section className="mx-auto max-w-md border-t border-b border-[#2c2b28] py-12 text-center">
        <h1 className="font-display text-2xl font-bold text-[#ece8df]">Application not found</h1>
        <p className="mt-2 text-sm text-[#b4afa3]">
          This application does not exist or may have been removed.
        </p>
        <div className="mt-6">
          <Link
            href="/staff"
            className="dossier-btn-primary inline-flex min-h-[44px] items-center gap-2 px-5 py-2 text-sm font-semibold sm:min-h-[38px]"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back to Applications</span>
          </Link>
        </div>
      </section>
    );
  }

  if (loading) {
    return (
      <div className="grid gap-8 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <SkeletonList rows={6} />
        </div>
        <div>
          <SkeletonList rows={4} />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <section className="mx-auto max-w-md border-t border-b border-[#2c2b28] py-12 text-center">
        <h1 className="font-display text-2xl font-bold text-[#ece8df]">Could not load application</h1>
        <p className="mt-2 text-sm text-[#b4afa3]">{error || "Unexpected error."}</p>
        <div className="mt-6 flex justify-center gap-3">
          <Link
            href="/staff"
            className="inline-flex min-h-[44px] items-center rounded-[2px] border border-[#2c2b28] bg-[#181816] px-4 py-2 text-sm font-medium text-[#b4afa3] hover:text-[#ece8df] sm:min-h-[38px]"
          >
            Back
          </Link>
          <button
            type="button"
            onClick={() => void fetchDetail({ silent: false })}
            className="dossier-btn-primary inline-flex min-h-[44px] items-center gap-1.5 px-4 py-2 text-sm font-semibold sm:min-h-[38px]"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      </section>
    );
  }

  const {
    application,
    staffActions,
    agreementAcceptances,
    botJobs,
    staffNotes,
    allowlistedRoles,
    otherApplications,
  } = data;

  const signatureMatches =
    Boolean(application.signature && application.character_name) &&
    normalizeForCompare(application.signature ?? "") ===
      normalizeForCompare(application.character_name ?? "");

  const qaEntries = [
    { label: "Previous Faction / Gang Experience", value: application.faction_experience },
    { label: "Why do you want to join?", value: application.application_reason },
    { label: "Recruiter / Referrer", value: application.recruiter },
    { label: "Server Experience", value: application.server_experience },
    { label: "Character Suitability", value: application.character_suitability },
  ];

  const sortedJobs: BotJobRow[] = [...botJobs].sort(
    (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at),
  );
  const sortedNotes = [...staffNotes].sort(
    (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
  );
  const sortedActions = [...staffActions].sort(
    (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
  );

  const noteCleanedLen = normalizeInput(noteBody, { allowNewlines: true }).length;
  const terminalReason = application.ck_reason || application.rejection_reason;

  return (
    <div className="space-y-6">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#2c2b28] pb-4">
        <Link
          href="/staff"
          className="inline-flex min-h-[40px] items-center gap-2 text-sm font-medium text-[#b4afa3] transition-colors hover:text-[#ece8df] sm:min-h-0"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Applications</span>
        </Link>

        <button
          type="button"
          onClick={() => void fetchDetail({ silent: true })}
          disabled={refreshing}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-[2px] border border-[#2c2b28] bg-[#181816] px-3 py-1.5 text-xs font-medium text-[#b4afa3] transition-colors hover:border-[#45433e] hover:text-[#ece8df] disabled:opacity-50 sm:min-h-[34px]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} aria-hidden="true" />
          <span>Refresh</span>
        </button>
      </div>

      <div className="grid items-start gap-8 lg:grid-cols-3">
        {/* LEFT COLUMN (2/3) — flat editorial sections */}
        <div className="space-y-8 lg:col-span-2">
          {/* Header */}
          <section className="space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2.5">
                  <StatusBadge status={application.status} />
                  <span className="font-mono text-xs text-[#8f8a7f]">
                    #{shortId(application.id)}
                  </span>
                </div>
                <h1 className="mt-2 truncate font-display text-3xl font-bold tracking-tight text-[#ece8df] sm:text-4xl">
                  {application.character_name || "Unnamed Character"}
                </h1>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#b4afa3]">
                  <span className="font-medium text-[#ece8df]">@{application.username}</span>
                  {application.discord_username &&
                  application.discord_username !== application.username ? (
                    <span className="text-[#8f8a7f]">({application.discord_username})</span>
                  ) : null}
                  <CopyIdButton value={application.user_id} label="Discord User ID" />
                </div>
              </div>

              <div className="flex gap-6 font-mono text-xs">
                <div>
                  <div className="text-[11px] text-[#8f8a7f]">IC Age</div>
                  <div className="mt-0.5 text-lg font-medium text-[#ece8df]">
                    {application.character_age ?? "—"}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#8f8a7f]">OOC Age</div>
                  <div className="mt-0.5 text-lg font-medium text-[#ece8df]">
                    {application.ooc_age ?? "—"}
                  </div>
                </div>
              </div>
            </div>

            <dl className="grid gap-4 border-t border-b border-[#2c2b28] py-4 text-xs sm:grid-cols-3">
              <div>
                <dt className="text-[#8f8a7f]">Submitted</dt>
                <dd className="mt-1 font-mono text-[#ece8df]">
                  <TimestampText iso={application.submitted_at || application.created_at} />
                </dd>
              </div>
              <div>
                <dt className="text-[#8f8a7f]">Reviewed</dt>
                <dd className="mt-1 font-mono text-[#ece8df]">
                  <TimestampText iso={application.reviewed_at} />
                </dd>
              </div>
              <div>
                <dt className="text-[#8f8a7f]">
                  {application.ck_at ? "CK Recorded" : "Last Updated"}
                </dt>
                <dd className="mt-1 font-mono text-[#ece8df]">
                  <TimestampText iso={application.ck_at || application.updated_at} />
                </dd>
              </div>
            </dl>
          </section>

          {/* Q&A */}
          <section>
            <h2 className="font-display text-2xl font-bold text-[#ece8df]">Answers</h2>
            <dl className="mt-3 divide-y divide-[#2c2b28] border-t border-b border-[#2c2b28]">
              {qaEntries.map((entry) => (
                <div key={entry.label} className="py-4">
                  <dt className="text-xs font-medium text-[#8f8a7f]">{entry.label}</dt>
                  <dd className="mt-1.5 whitespace-pre-wrap break-words text-sm leading-relaxed text-[#ece8df]">
                    {entry.value || "—"}
                  </dd>
                </div>
              ))}
            </dl>
          </section>

          {/* CK Agreement */}
          <section className="space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-display text-2xl font-bold text-[#ece8df]">CK Agreement</h2>
              <span
                className={`text-xs font-medium uppercase tracking-wide ${
                  application.agreement_accepted ? "text-[#a8b482]" : "text-[#d46a6a]"
                }`}
              >
                {application.agreement_accepted ? "Accepted" : "Not Accepted"}
              </span>
            </div>

            <dl className="grid gap-4 border-t border-b border-[#2c2b28] py-4 text-xs sm:grid-cols-3">
              <div>
                <dt className="text-[#8f8a7f]">Version</dt>
                <dd className="mt-1 font-mono text-sm text-[#ece8df]">
                  {formatAgreementVersion(application.agreement_version)}
                </dd>
              </div>
              <div>
                <dt className="text-[#8f8a7f]">Accepted</dt>
                <dd className="mt-1 font-mono text-[#ece8df]">
                  <TimestampText iso={application.agreement_timestamp} />
                </dd>
              </div>
              <div>
                <dt className="text-[#8f8a7f]">Signature</dt>
                <dd className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[#ece8df]">
                  <span className="truncate">{application.signature || "—"}</span>
                  {application.signature ? (
                    signatureMatches ? (
                      <span className="font-sans text-[11px] font-medium text-[#a8b482]">
                        Match
                      </span>
                    ) : (
                      <span className="rounded-[2px] border border-[#c4a35a]/60 px-1.5 py-0.5 font-sans text-[11px] font-medium text-[#d1b470]">
                        Mismatch
                      </span>
                    )
                  ) : null}
                </dd>
              </div>
            </dl>

            {agreementAcceptances.length > 0 ? (
              <div>
                <p className="mb-2 text-xs font-medium text-[#8f8a7f]">
                  Agreement log ({agreementAcceptances.length})
                </p>
                <ul className="divide-y divide-[#2c2b28]/70 border-t border-b border-[#2c2b28] text-xs">
                  {agreementAcceptances.map((entry) => (
                    <li
                      key={entry.id}
                      className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                    >
                      <span className="font-mono text-[#b4afa3]">
                        {formatAgreementVersion(entry.agreement_version)} ·{" "}
                        <span className={entry.accepted ? "text-[#a8b482]" : "text-[#d46a6a]"}>
                          {entry.accepted ? "Accepted" : "Declined"}
                        </span>
                      </span>
                      <TimestampText
                        iso={entry.accepted_at}
                        className="font-mono text-[11px] text-[#8f8a7f]"
                      />
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </section>

          {/* Other Applications */}
          {otherApplications.length > 0 ? (
            <section>
              <div className="flex items-baseline gap-2.5">
                <h2 className="font-display text-2xl font-bold text-[#ece8df]">
                  Other Applications
                </h2>
                <span className="font-mono text-xs text-[#8f8a7f]">
                  @{application.username} · {otherApplications.length}
                </span>
              </div>

              <div className="mt-3 divide-y divide-[#2c2b28] border-t border-b border-[#2c2b28]">
                {otherApplications.map((other) => (
                  <Link
                    key={other.id}
                    href={`/staff/applications/${other.id}`}
                    className="flex flex-wrap items-center justify-between gap-3 py-3 transition-colors hover:bg-[#1e1e1b] sm:px-2"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="truncate text-sm font-medium text-[#ece8df]">
                          {other.character_name || "Unnamed"}
                        </span>
                        <StatusBadge status={other.status} />
                        <span className="font-mono text-[11px] text-[#8f8a7f]">
                          #{shortId(other.id)}
                        </span>
                      </div>
                      {other.ck_reason || other.rejection_reason ? (
                        <p className="mt-1 line-clamp-1 text-xs text-[#b4afa3]">
                          {other.ck_reason || other.rejection_reason}
                        </p>
                      ) : null}
                    </div>
                    <TimestampText
                      iso={other.submitted_at || other.created_at}
                      mode="datetime"
                      className="shrink-0 font-mono text-[11px] text-[#8f8a7f]"
                    />
                  </Link>
                ))}
              </div>
            </section>
          ) : null}
        </div>

        {/* RIGHT STICKY COLUMN (1/3) — separated by single left hairline rule */}
        <aside className="space-y-8 border-t border-[#2c2b28] pt-8 lg:sticky lg:top-24 lg:border-t-0 lg:border-l lg:border-[#2c2b28] lg:pl-8 lg:pt-0">
          {/* Actions */}
          <section className="space-y-4">
            <h2 className="font-display text-xl font-bold text-[#ece8df]">Actions</h2>

            {actionError ? <InlineAlert variant="error">{actionError}</InlineAlert> : null}

            {application.status === "PENDING" ? (
              <div className="space-y-4">
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <label
                      htmlFor="approve-role-select"
                      className="text-xs font-medium text-[#b4afa3]"
                    >
                      Role to grant
                    </label>
                    <span className="text-[11px] text-[#8f8a7f]">Allowlisted</span>
                  </div>

                  {allowlistedRoles.length === 0 ? (
                    <InlineAlert variant="warning">
                      No allowlisted roles available. Set{" "}
                      <code className="dossier-code-chip">APPROVED_ROLE_IDS</code> and sync roles
                      before approving.
                    </InlineAlert>
                  ) : (
                    <select
                      id="approve-role-select"
                      value={selectedRoleId}
                      onChange={(e) => setSelectedRoleId(e.target.value)}
                      className="dossier-input min-h-[44px] sm:min-h-0"
                    >
                      <option value="">Select role to grant…</option>
                      {allowlistedRoles.map((role) => (
                        <option key={role.role_id} value={role.role_id}>
                          {role.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {!application.agreement_accepted ? (
                  <InlineAlert variant="error">
                    Cannot approve until the CK Agreement is accepted.
                  </InlineAlert>
                ) : null}

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={handleApprove}
                    disabled={
                      !selectedRoleId ||
                      !application.agreement_accepted ||
                      allowlistedRoles.length === 0 ||
                      actionBusy !== null
                    }
                    className="dossier-btn-primary inline-flex min-h-[44px] items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-45 sm:min-h-[38px]"
                  >
                    {actionBusy === "approve" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : null}
                    <span>Approve</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setModalError(null);
                      setModalVariant("reject");
                    }}
                    disabled={actionBusy !== null}
                    className="dossier-btn-danger inline-flex min-h-[44px] items-center justify-center px-3 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-45 sm:min-h-[38px]"
                  >
                    Reject
                  </button>
                </div>

                <InterviewActionBlock
                  interviewThreadId={application.interview_thread_id}
                  activeInterviewJob={activeInterviewJob}
                  busy={actionBusy === "interview"}
                  disabled={actionBusy !== null}
                  onOpen={handleOpenInterview}
                />
              </div>
            ) : application.status === "APPROVED" ? (
              <div className="space-y-5">
                <div className="border-l-2 border-[#8d9968] pl-3">
                  <div className="text-[11px] text-[#8f8a7f]">Assigned role</div>
                  <div className="mt-1 flex items-center gap-2 text-sm font-medium text-[#ece8df]">
                    {assignedRole ? (
                      <>
                        <span
                          className="h-2 w-2 shrink-0 rounded-[1px]"
                          style={{ backgroundColor: roleColorToHex(assignedRole.color) }}
                          aria-hidden="true"
                        />
                        <span>{assignedRole.name}</span>
                      </>
                    ) : (
                      <span className="font-mono text-xs text-[#b4afa3]">
                        {application.assigned_role_id
                          ? `Role ${application.assigned_role_id}`
                          : "Unrecorded"}
                      </span>
                    )}
                  </div>
                </div>

                {/* Change Role */}
                <div className="space-y-2.5 border-t border-[#2c2b28] pt-4">
                  <div className="flex items-baseline justify-between">
                    <span className="text-xs font-medium text-[#ece8df]">Change role</span>
                    <span className="text-[11px] text-[#8f8a7f]">Swaps rank</span>
                  </div>

                  {allowlistedRoles.length === 0 ? (
                    <p className="text-xs text-[#d1b470]">
                      Sync <code className="dossier-code-chip">APPROVED_ROLE_IDS</code> to enable
                      role changes.
                    </p>
                  ) : (
                    <>
                      <select
                        aria-label="New rank role"
                        value={promoteRoleId}
                        onChange={(e) => setPromoteRoleId(e.target.value)}
                        className="dossier-input min-h-[44px] sm:min-h-0"
                      >
                        <option value="">Select new role…</option>
                        {allowlistedRoles.map((role) => {
                          const isCurrent = role.role_id === application.assigned_role_id;
                          return (
                            <option
                              key={role.role_id}
                              value={role.role_id}
                              disabled={isCurrent}
                            >
                              {role.name}
                              {isCurrent ? " (Current)" : ""}
                            </option>
                          );
                        })}
                      </select>

                      <input
                        type="text"
                        aria-label="Promotion reason"
                        value={promoteReason}
                        onChange={(e) => setPromoteReason(e.target.value)}
                        maxLength={500}
                        placeholder="Optional note…"
                        className="dossier-input min-h-[44px] sm:min-h-0"
                      />

                      <button
                        type="button"
                        onClick={handlePromote}
                        disabled={!promoteRoleId || actionBusy !== null}
                        className="dossier-btn-primary inline-flex min-h-[44px] w-full items-center justify-center gap-2 px-3 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-45 sm:min-h-[38px]"
                      >
                        {actionBusy === "promote" ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : null}
                        <span>Update Role</span>
                      </button>
                    </>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setModalError(null);
                    setModalVariant("ck");
                  }}
                  disabled={actionBusy !== null}
                  className="dossier-btn-danger inline-flex min-h-[44px] w-full items-center justify-center px-4 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-45 sm:min-h-[38px]"
                >
                  CK Member
                </button>

                <InterviewActionBlock
                  interviewThreadId={application.interview_thread_id}
                  activeInterviewJob={activeInterviewJob}
                  busy={actionBusy === "interview"}
                  disabled={actionBusy !== null}
                  onOpen={handleOpenInterview}
                />
              </div>
            ) : (
              <div className="space-y-2 border-l-2 border-[#2c2b28] pl-3">
                <div className="flex items-center gap-2.5">
                  <StatusBadge status={application.status} />
                  <TimestampText
                    iso={application.ck_at || application.reviewed_at || application.updated_at}
                    className="font-mono text-[11px] text-[#8f8a7f]"
                  />
                </div>
                {terminalReason ? (
                  <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-[#b4afa3]">
                    <span className="font-medium text-[#ece8df]">
                      {application.ck_reason ? "CK reason: " : "Reason: "}
                    </span>
                    {terminalReason}
                  </p>
                ) : null}
              </div>
            )}
          </section>

          {/* Discord Sync */}
          <section className="space-y-3 border-t border-[#2c2b28] pt-6">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="font-display text-xl font-bold text-[#ece8df]">Discord Sync</h2>
              {hasActiveJobs ? (
                <span className="font-mono text-[11px] text-[#d1b470]">Polling 4s</span>
              ) : null}
            </div>

            {retryError ? <InlineAlert variant="error">{retryError}</InlineAlert> : null}

            {sortedJobs.length === 0 ? (
              <p className="text-xs text-[#8f8a7f]">No sync jobs recorded yet.</p>
            ) : (
              <ul className="divide-y divide-[#2c2b28] border-t border-b border-[#2c2b28]">
                {sortedJobs.map((job) => (
                  <li key={job.id} className="space-y-1.5 py-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[#ece8df]">
                        {formatJobTypeLabel(job.job_type)}
                      </span>
                      <BotSyncBadge status={job.status} hasError={Boolean(job.last_error)} />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-[#8f8a7f]">
                      <span>
                        {job.attempts}/{job.max_attempts} attempts
                      </span>
                      <TimestampText
                        iso={job.completed_at || job.updated_at || job.created_at}
                        mode="relative"
                      />
                    </div>

                    {job.discord_thread_id ? (
                      <div className="flex items-center gap-1.5 font-mono text-[11px] text-[#b4afa3]">
                        <span>Thread</span>
                        <CopyIdButton value={job.discord_thread_id} label="Interview Thread ID" />
                      </div>
                    ) : null}

                    {job.last_error ? (
                      <p
                        className={`border-l-2 py-0.5 pl-2.5 text-[11px] leading-relaxed break-words ${
                          job.status === "FAILED"
                            ? "border-[#9e3535] text-[#d46a6a]"
                            : "border-[#c4a35a] text-[#d1b470]"
                        }`}
                      >
                        {job.last_error}
                      </p>
                    ) : null}

                    {job.status === "FAILED" ? (
                      <button
                        type="button"
                        onClick={() => void handleRetryJob(job.id)}
                        disabled={retryingJobId !== null}
                        className="mt-1 inline-flex min-h-[38px] items-center gap-1.5 rounded-[2px] border border-[#2c2b28] bg-[#181816] px-2.5 py-1 text-[11px] font-medium text-[#ece8df] hover:border-[#45433e] disabled:opacity-50 sm:min-h-0"
                      >
                        {retryingJobId === job.id ? (
                          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                        ) : (
                          <RotateCcw className="h-3 w-3" aria-hidden="true" />
                        )}
                        <span>Retry</span>
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Notes */}
          <section className="space-y-3 border-t border-[#2c2b28] pt-6">
            <div>
              <h2 className="font-display text-xl font-bold text-[#ece8df]">Notes</h2>
              <p className="mt-0.5 text-[11px] text-[#8f8a7f]">
                Staff only. Permanent — cannot be edited or deleted once posted.
              </p>
            </div>

            {sortedNotes.length > 0 ? (
              <ul className="divide-y divide-[#2c2b28] border-t border-b border-[#2c2b28]">
                {sortedNotes.map((note) => (
                  <li key={note.id} className="py-3">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-medium text-[#ece8df]">@{note.author_username}</span>
                      <TimestampText
                        iso={note.created_at}
                        mode="relative"
                        className="font-mono text-[#8f8a7f]"
                      />
                    </div>
                    <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-relaxed text-[#b4afa3]">
                      {note.body}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-[#8f8a7f]">No notes yet.</p>
            )}

            <form onSubmit={handleAddNote} className="space-y-2.5 pt-2">
              <div className="flex items-center justify-between">
                <label htmlFor="staff-note-input" className="text-xs font-medium text-[#b4afa3]">
                  Add note
                </label>
                <span
                  className={`font-mono text-[11px] tabular-nums ${
                    noteCleanedLen > APPLICATION_FIELD_LIMITS.noteBody.max
                      ? "text-[#d46a6a]"
                      : "text-[#8f8a7f]"
                  }`}
                >
                  {noteCleanedLen}/{APPLICATION_FIELD_LIMITS.noteBody.max}
                </span>
              </div>
              <textarea
                id="staff-note-input"
                rows={3}
                value={noteBody}
                onChange={(e) => {
                  setNoteBody(e.target.value);
                  if (noteError) setNoteError(null);
                }}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !noteSubmitting) {
                    e.preventDefault();
                    void submitNote();
                  }
                }}
                disabled={noteSubmitting}
                placeholder="Write background checks or handoff notes… (Ctrl+Enter)"
                className={`dossier-input resize-y ${noteError ? "border-[#d46a6a]" : ""}`}
              />
              {noteError ? <p className="text-xs text-[#d46a6a]">{noteError}</p> : null}
              <button
                type="submit"
                disabled={
                  noteSubmitting ||
                  noteCleanedLen < APPLICATION_FIELD_LIMITS.noteBody.min ||
                  noteCleanedLen > APPLICATION_FIELD_LIMITS.noteBody.max
                }
                className="dossier-btn-primary inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-45 sm:min-h-[36px]"
              >
                {noteSubmitting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : null}
                <span>Add Note</span>
              </button>
            </form>
          </section>

          {/* History */}
          <section className="space-y-3 border-t border-[#2c2b28] pt-6">
            <h2 className="font-display text-xl font-bold text-[#ece8df]">History</h2>

            {sortedActions.length === 0 ? (
              <p className="text-xs text-[#8f8a7f]">No events recorded yet.</p>
            ) : (
              <ol className="divide-y divide-[#2c2b28] border-t border-b border-[#2c2b28]">
                {sortedActions.map((action) => {
                  const roleMeta = extractRoleMetadata(action);
                  return (
                    <li key={action.id} className="space-y-1 py-3">
                      <div className="text-xs font-medium text-[#ece8df]">
                        {formatStaffActionLabel(action.action)}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-1.5 text-[11px] text-[#8f8a7f]">
                        <span>
                          {action.staff_username ? `@${action.staff_username}` : action.staff_id}
                        </span>
                        <span>·</span>
                        <TimestampText iso={action.created_at} mode="relative" className="font-mono" />
                      </div>
                      {roleMeta ? (
                        <div className="font-mono text-[11px] text-[#b4afa3]">Role: {roleMeta}</div>
                      ) : null}
                      {action.reason ? (
                        <p className="whitespace-pre-wrap break-words text-[11px] leading-relaxed text-[#b4afa3]">
                          {action.reason}
                        </p>
                      ) : null}
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        </aside>
      </div>

      <ConfirmReasonModal
        open={modalVariant !== null}
        variant={modalVariant === "ck" ? "ck" : "reject"}
        characterName={application.character_name}
        applicantUsername={application.username}
        submitting={actionBusy === "reject" || actionBusy === "ck"}
        error={modalError}
        onClose={() => {
          if (actionBusy !== "reject" && actionBusy !== "ck") {
            setModalVariant(null);
            setModalError(null);
          }
        }}
        onConfirm={handleConfirmReason}
      />
    </div>
  );
}

function InterviewActionBlock({
  interviewThreadId,
  activeInterviewJob,
  busy,
  disabled,
  onOpen,
}: {
  interviewThreadId: string | null;
  activeInterviewJob: BotJobRow | null;
  busy: boolean;
  disabled: boolean;
  onOpen: () => void;
}) {
  if (interviewThreadId) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 border-l-2 border-[#8d9968] py-1 pl-3 text-xs">
        <span className="font-medium text-[#a8b482]">Interview thread open</span>
        <CopyIdButton value={interviewThreadId} label="Interview Thread ID" />
      </div>
    );
  }

  if (activeInterviewJob) {
    return (
      <div className="flex items-center justify-between gap-2 border-l-2 border-[#c4a35a] py-1 pl-3 text-xs">
        <span className="font-medium text-[#d1b470]">Interview thread queued</span>
        <BotSyncBadge status={activeInterviewJob.status} />
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={onOpen}
      disabled={disabled}
      className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[2px] border border-[#2c2b28] bg-[#181816] px-4 py-2 text-xs font-medium text-[#ece8df] transition-colors hover:border-[#45433e] disabled:cursor-not-allowed disabled:opacity-45 sm:min-h-[38px]"
    >
      {busy ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
      ) : null}
      <span>Open Interview Thread</span>
    </button>
  );
}
