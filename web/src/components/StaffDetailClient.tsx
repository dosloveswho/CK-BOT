"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  History,
  Loader2,
  Lock,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  UserCheck,
  XCircle,
} from "lucide-react";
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

  // Empty default on Approve role selection — prevents accidental wrong-rank grants!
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
            payload?.error || "You do not have the required staff role to inspect this dossier.",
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
            setError(payload?.error || "Failed to load application dossier.");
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
          setError("Network error while loading this application dossier.");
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

      showToast("Application approved. Bot role sync queued.", "success");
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
        mode === "ck"
          ? "Character Kill recorded. Bot sync queued."
          : "Application rejected. Notification queued.",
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
        const msg = payload?.error || "Could not promote member.";
        setActionError(msg);
        showToast(msg, "error");
        return;
      }

      setPromoteRoleId("");
      setPromoteReason("");
      showToast("Rank change saved. Bot role swap queued.", "success");
      await fetchDetail({ silent: true });
    } catch {
      const msg = "Network error while promoting member.";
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

      showToast("Interview thread creation queued.", "success");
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
        const msg = payload?.error || "Could not retry this bot job.";
        setRetryError(msg);
        showToast(msg, "error");
        return;
      }

      showToast("Bot sync job re-queued.", "info");
      await fetchDetail({ silent: true });
    } catch {
      const msg = "Network error while retrying bot job.";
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
      showToast("Internal note added.", "success");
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
      <section className="dossier-card mx-auto max-w-lg p-8 text-center sm:p-10">
        <h1 className="text-xl font-semibold text-[#f3f4f6]">Application Not Found</h1>
        <p className="mt-2 text-sm text-[#9aa3b2]">
          This dossier does not exist or may have been removed.
        </p>
        <div className="mt-6">
          <Link
            href="/staff"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#343b4a] bg-[#f3f4f6] px-4 py-2 text-sm font-semibold text-[#0a0b0e] hover:bg-[#e5e7eb] sm:min-h-0"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Back to Queue</span>
          </Link>
        </div>
      </section>
    );
  }

  if (loading) {
    return (
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="dossier-card p-6 lg:col-span-2">
          <SkeletonList rows={6} />
        </div>
        <div className="dossier-card p-6">
          <SkeletonList rows={4} />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <section className="dossier-card mx-auto max-w-lg p-8 text-center">
        <h1 className="text-lg font-semibold text-[#f3f4f6]">Unable to Load Dossier</h1>
        <p className="mt-2 text-sm text-[#9aa3b2]">{error || "Unexpected error."}</p>
        <div className="mt-6 flex justify-center gap-3">
          <Link
            href="/staff"
            className="inline-flex min-h-[44px] items-center rounded-lg border border-[#232732] bg-[#171a21] px-4 py-2 text-sm font-medium text-[#9aa3b2] hover:text-[#f3f4f6] sm:min-h-0"
          >
            Back to Queue
          </Link>
          <button
            type="button"
            onClick={() => void fetchDetail({ silent: false })}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#343b4a] bg-[#f3f4f6] px-4 py-2 text-sm font-semibold text-[#0a0b0e] hover:bg-[#e5e7eb] sm:min-h-0"
          >
            <RefreshCw className="h-4 w-4" />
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

  const avatarInitial = (application.username?.[0] || "?").toUpperCase();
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
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/staff"
          className="inline-flex min-h-[40px] items-center gap-2 text-sm font-medium text-[#9aa3b2] transition-colors hover:text-[#f3f4f6] sm:min-h-0"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Back to Review Queue</span>
        </Link>

        <button
          type="button"
          onClick={() => void fetchDetail({ silent: true })}
          disabled={refreshing}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[#232732] bg-[#111318] px-3 py-1.5 text-xs font-medium text-[#9aa3b2] transition-colors hover:border-[#343b4a] hover:text-[#f3f4f6] disabled:opacity-50 sm:min-h-0"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} aria-hidden="true" />
          <span>Refresh</span>
        </button>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-3">
        {/* LEFT COLUMN (2/3) */}
        <div className="space-y-6 lg:col-span-2">
          {/* Dossier Header */}
          <section className="dossier-card p-5 sm:p-7">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex min-w-0 items-start gap-4">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[#232732] bg-[#171a21] font-mono text-lg font-semibold text-[#d99a2b]">
                  {avatarInitial}
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <StatusBadge status={application.status} />
                    <span className="font-mono text-xs text-[#858e9e]">
                      #{shortId(application.id)}
                    </span>
                  </div>
                  <h1 className="mt-2 truncate text-2xl font-semibold tracking-tight text-[#f3f4f6]">
                    {application.character_name || "Unnamed Character"}
                  </h1>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#9aa3b2]">
                    <span className="font-medium text-[#f3f4f6]">@{application.username}</span>
                    {application.discord_username &&
                    application.discord_username !== application.username ? (
                      <span className="text-[#858e9e]">({application.discord_username})</span>
                    ) : null}
                    <span className="text-[#343b4a]">·</span>
                    <CopyIdButton value={application.user_id} label="Discord User ID" />
                  </div>
                </div>
              </div>

              <div className="flex gap-2.5 font-mono text-xs">
                <div className="rounded-lg border border-[#232732] bg-[#171a21] px-3 py-2 text-center">
                  <div className="text-[10px] uppercase tracking-wider text-[#858e9e]">IC</div>
                  <div className="mt-0.5 text-sm font-semibold text-[#f3f4f6]">
                    {application.character_age ?? "—"}
                  </div>
                </div>
                <div className="rounded-lg border border-[#232732] bg-[#171a21] px-3 py-2 text-center">
                  <div className="text-[10px] uppercase tracking-wider text-[#858e9e]">OOC</div>
                  <div className="mt-0.5 text-sm font-semibold text-[#f3f4f6]">
                    {application.ooc_age ?? "—"}
                  </div>
                </div>
              </div>
            </div>

            <dl className="mt-6 grid gap-3 border-t border-[#232732] pt-5 text-xs sm:grid-cols-3">
              <div className="rounded-lg border border-[#232732] bg-[#171a21]/60 px-3.5 py-2.5">
                <dt className="font-mono text-[10px] uppercase tracking-wider text-[#858e9e]">
                  Submitted
                </dt>
                <dd className="mt-1 font-mono text-[#f3f4f6]">
                  <TimestampText iso={application.submitted_at || application.created_at} />
                </dd>
              </div>
              <div className="rounded-lg border border-[#232732] bg-[#171a21]/60 px-3.5 py-2.5">
                <dt className="font-mono text-[10px] uppercase tracking-wider text-[#858e9e]">
                  Reviewed
                </dt>
                <dd className="mt-1 font-mono text-[#f3f4f6]">
                  <TimestampText iso={application.reviewed_at} />
                </dd>
              </div>
              <div className="rounded-lg border border-[#232732] bg-[#171a21]/60 px-3.5 py-2.5">
                <dt className="font-mono text-[10px] uppercase tracking-wider text-[#858e9e]">
                  {application.ck_at ? "CK Recorded" : "Last Updated"}
                </dt>
                <dd className="mt-1 font-mono text-[#f3f4f6]">
                  <TimestampText iso={application.ck_at || application.updated_at} />
                </dd>
              </div>
            </dl>
          </section>

          {/* RP Questionnaire Responses */}
          <section className="dossier-card p-5 sm:p-7">
            <div className="mb-5 border-b border-[#232732] pb-4">
              <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#858e9e]">
                Dossier Responses
              </p>
              <h2 className="mt-1 text-lg font-semibold text-[#f3f4f6]">
                Roleplay Questionnaire
              </h2>
            </div>

            <div className="space-y-4">
              {qaEntries.map((entry) => (
                <div
                  key={entry.label}
                  className="rounded-lg border border-[#232732] bg-[#171a21]/70 p-4"
                >
                  <h3 className="text-xs font-medium uppercase tracking-wider text-[#858e9e]">
                    {entry.label}
                  </h3>
                  <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-[#f3f4f6]">
                    {entry.value || "—"}
                  </p>
                </div>
              ))}
            </div>
          </section>

          {/* CK Agreement Verification Card */}
          <section className="dossier-card p-5 sm:p-7">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#232732] pb-4">
              <div>
                <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#858e9e]">
                  Verification
                </p>
                <h2 className="mt-1 text-lg font-semibold text-[#f3f4f6]">
                  CK Agreement Status
                </h2>
              </div>
              {application.agreement_accepted ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#34a874]/30 bg-[#34a874]/10 px-3 py-1 text-xs font-medium text-[#59c191]">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Accepted</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#d94f56]/35 bg-[#d94f56]/10 px-3 py-1 text-xs font-medium text-[#e6787d]">
                  <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Not Accepted</span>
                </span>
              )}
            </div>

            <dl className="mt-5 grid gap-3 text-xs sm:grid-cols-3">
              <div className="rounded-lg border border-[#232732] bg-[#171a21]/70 px-3.5 py-3">
                <dt className="font-mono text-[10px] uppercase tracking-wider text-[#858e9e]">
                  Version
                </dt>
                <dd className="mt-1 font-mono text-sm text-[#f3f4f6]">
                  {formatAgreementVersion(application.agreement_version)}
                </dd>
              </div>
              <div className="rounded-lg border border-[#232732] bg-[#171a21]/70 px-3.5 py-3">
                <dt className="font-mono text-[10px] uppercase tracking-wider text-[#858e9e]">
                  Accepted Timestamp
                </dt>
                <dd className="mt-1 font-mono text-[#f3f4f6]">
                  <TimestampText iso={application.agreement_timestamp} />
                </dd>
              </div>
              <div className="rounded-lg border border-[#232732] bg-[#171a21]/70 px-3.5 py-3">
                <dt className="font-mono text-[10px] uppercase tracking-wider text-[#858e9e]">
                  Signature
                </dt>
                <dd className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-[#f3f4f6]">
                  <span className="truncate">{application.signature || "—"}</span>
                  {application.signature ? (
                    signatureMatches ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[#34a874]/35 bg-[#34a874]/10 px-1.5 py-0.5 text-[10px] text-[#59c191]">
                        <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>Match</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full border border-[#d99a2b]/45 bg-[#d99a2b]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#ecc16b]">
                        <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>Mismatch</span>
                      </span>
                    )
                  ) : null}
                </dd>
              </div>
            </dl>

            {agreementAcceptances.length > 0 ? (
              <div className="mt-4 border-t border-[#232732] pt-4">
                <p className="mb-2 font-mono text-[10px] uppercase tracking-wider text-[#858e9e]">
                  Agreement Log ({agreementAcceptances.length})
                </p>
                <ul className="space-y-1.5 text-xs">
                  {agreementAcceptances.map((entry) => (
                    <li
                      key={entry.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#232732] bg-[#171a21]/40 px-3 py-2"
                    >
                      <span className="font-mono text-[#9aa3b2]">
                        {formatAgreementVersion(entry.agreement_version)} ·{" "}
                        <span className={entry.accepted ? "text-[#59c191]" : "text-[#e6787d]"}>
                          {entry.accepted ? "Accepted" : "Declined"}
                        </span>
                      </span>
                      <TimestampText
                        iso={entry.accepted_at}
                        className="font-mono text-[11px] text-[#858e9e]"
                      />
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </section>

          {/* Other Applications by Applicant */}
          {otherApplications.length > 0 ? (
            <section className="dossier-card p-5 sm:p-7">
              <div className="mb-4 flex items-center gap-2 border-b border-[#232732] pb-3.5">
                <History className="h-4 w-4 text-[#858e9e]" aria-hidden="true" />
                <h2 className="text-base font-semibold text-[#f3f4f6]">
                  Other Applications by @{application.username}
                </h2>
                <span className="rounded-full border border-[#232732] bg-[#171a21] px-2 py-0.5 font-mono text-[11px] text-[#9aa3b2]">
                  {otherApplications.length}
                </span>
              </div>

              <div className="space-y-2.5">
                {otherApplications.map((other) => (
                  <Link
                    key={other.id}
                    href={`/staff/applications/${other.id}`}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#232732] bg-[#171a21]/60 px-4 py-3 transition-colors hover:border-[#343b4a] hover:bg-[#1a1e27]"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-medium text-[#f3f4f6]">
                          {other.character_name || "Unnamed"}
                        </span>
                        <StatusBadge status={other.status} />
                        <span className="font-mono text-[11px] text-[#858e9e]">
                          #{shortId(other.id)}
                        </span>
                      </div>
                      {other.ck_reason || other.rejection_reason ? (
                        <p className="mt-1 line-clamp-1 text-xs text-[#9aa3b2]">
                          {other.ck_reason || other.rejection_reason}
                        </p>
                      ) : null}
                    </div>
                    <TimestampText
                      iso={other.submitted_at || other.created_at}
                      mode="datetime"
                      className="shrink-0 font-mono text-[11px] text-[#858e9e]"
                    />
                  </Link>
                ))}
              </div>
            </section>
          ) : null}
        </div>

        {/* RIGHT STICKY COLUMN (1/3) */}
        <aside className="space-y-5 lg:sticky lg:top-24">
          {/* Decision Panel */}
          <section className="dossier-card p-5">
            <div className="border-b border-[#232732] pb-3.5">
              <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#858e9e]">
                Decision Console
              </p>
              <h2 className="mt-1 text-base font-semibold text-[#f3f4f6]">Review Actions</h2>
            </div>

            {actionError ? (
              <div className="mt-4">
                <InlineAlert variant="error">{actionError}</InlineAlert>
              </div>
            ) : null}

            {application.status === "PENDING" ? (
              <div className="mt-4 space-y-4">
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <label
                      htmlFor="approve-role-select"
                      className="text-xs font-medium text-[#9aa3b2]"
                    >
                      Assign Approved Role
                    </label>
                    <span className="font-mono text-[10px] uppercase tracking-wider text-[#858e9e]">
                      Allowlisted
                    </span>
                  </div>

                  {allowlistedRoles.length === 0 ? (
                    <InlineAlert variant="warning">
                      No allowlisted roles are available. Configure{" "}
                      <code className="font-mono">APPROVED_ROLE_IDS</code> and sync{" "}
                      <code className="font-mono">guild_roles_cache</code> before approving.
                    </InlineAlert>
                  ) : (
                    <select
                      id="approve-role-select"
                      value={selectedRoleId}
                      onChange={(e) => setSelectedRoleId(e.target.value)}
                      className="dossier-input min-h-[44px] text-base sm:min-h-0 sm:text-xs"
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
                    Cannot approve until the applicant has accepted the CK Agreement.
                  </InlineAlert>
                ) : null}

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={handleApprove}
                    disabled={
                      !selectedRoleId ||
                      !application.agreement_accepted ||
                      allowlistedRoles.length === 0 ||
                      actionBusy !== null
                    }
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-[#343b4a] bg-[#f3f4f6] px-3 py-2 text-xs font-semibold text-[#0a0b0e] transition-colors hover:bg-[#e5e7eb] disabled:cursor-not-allowed disabled:opacity-45 sm:min-h-[38px]"
                  >
                    {actionBusy === "approve" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>Approve</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setModalError(null);
                      setModalVariant("reject");
                    }}
                    disabled={actionBusy !== null}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-[#b43b40] bg-[#b43b40] px-3 py-2 text-xs font-semibold text-[#f3f4f6] transition-colors hover:bg-[#c5444a] disabled:cursor-not-allowed disabled:opacity-45 sm:min-h-[38px]"
                  >
                    <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Reject</span>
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
              <div className="mt-4 space-y-4">
                <div className="rounded-lg border border-[#34a874]/30 bg-[#34a874]/10 p-3.5">
                  <div className="font-mono text-[10px] uppercase tracking-wider text-[#59c191]">
                    Assigned Role
                  </div>
                  <div className="mt-1.5 flex items-center gap-2 text-sm font-medium text-[#f3f4f6]">
                    {assignedRole ? (
                      <>
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: roleColorToHex(assignedRole.color) }}
                        />
                        <span>{assignedRole.name}</span>
                      </>
                    ) : (
                      <span className="font-mono text-xs text-[#9aa3b2]">
                        {application.assigned_role_id
                          ? `Role ${application.assigned_role_id}`
                          : "Unrecorded"}
                      </span>
                    )}
                  </div>
                </div>

                {/* Promote / Change Role */}
                <div className="space-y-2.5 rounded-lg border border-[#232732] bg-[#171a21] p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[10px] uppercase tracking-wider text-[#e7b455]">
                      Promote / Change Role
                    </span>
                    <span className="font-mono text-[10px] text-[#858e9e]">Swaps rank</span>
                  </div>

                  {allowlistedRoles.length === 0 ? (
                    <p className="text-xs text-[#ecc16b]">
                      Sync <span className="font-mono">APPROVED_ROLE_IDS</span> to enable role changes.
                    </p>
                  ) : (
                    <>
                      <select
                        aria-label="New rank role"
                        value={promoteRoleId}
                        onChange={(e) => setPromoteRoleId(e.target.value)}
                        className="dossier-input min-h-[44px] py-2 text-base sm:min-h-0 sm:text-xs"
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
                        placeholder="Optional note / promotion reason…"
                        className="dossier-input min-h-[44px] py-2 text-base sm:min-h-0 sm:text-xs"
                      />

                      <button
                        type="button"
                        onClick={handlePromote}
                        disabled={!promoteRoleId || actionBusy !== null}
                        className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-[#343b4a] bg-[#f3f4f6] px-3 py-2 text-xs font-semibold text-[#0a0b0e] transition-colors hover:bg-[#e5e7eb] disabled:cursor-not-allowed disabled:opacity-45 sm:min-h-[38px]"
                      >
                        {actionBusy === "promote" ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>Promote / Update Role</span>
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
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-[#b43b40] bg-[#b43b40] px-4 py-2.5 text-xs font-semibold text-[#f3f4f6] transition-colors hover:bg-[#c5444a] disabled:cursor-not-allowed disabled:opacity-45 sm:min-h-[38px]"
                >
                  <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                  <span>CK Member</span>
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
              <div className="mt-4 space-y-3">
                <div className="rounded-lg border border-[#232732] bg-[#171a21] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] uppercase tracking-wider text-[#858e9e]">
                      Decision Finalized
                    </span>
                    <StatusBadge status={application.status} />
                  </div>
                  {terminalReason ? (
                    <p className="mt-3 whitespace-pre-wrap break-words text-xs leading-relaxed text-[#9aa3b2]">
                      <span className="font-medium text-[#f3f4f6]">
                        {application.ck_reason ? "CK Reason: " : "Reason: "}
                      </span>
                      {terminalReason}
                    </p>
                  ) : null}
                  <div className="mt-3 border-t border-[#232732] pt-2.5 font-mono text-[11px] text-[#858e9e]">
                    <TimestampText
                      iso={application.ck_at || application.reviewed_at || application.updated_at}
                    />
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* Bot Sync Queue Panel */}
          <section className="dossier-card p-5">
            <div className="flex items-center justify-between gap-2 border-b border-[#232732] pb-3.5">
              <div>
                <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#858e9e]">
                  Discord Worker
                </p>
                <h2 className="mt-1 text-base font-semibold text-[#f3f4f6]">Bot Sync Queue</h2>
              </div>
              {hasActiveJobs ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#d99a2b]/30 bg-[#d99a2b]/10 px-2 py-0.5 font-mono text-[10px] text-[#e7b455]">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#d99a2b]" />
                  <span>Auto 4s</span>
                </span>
              ) : null}
            </div>

            {retryError ? (
              <div className="mt-3">
                <InlineAlert variant="error">{retryError}</InlineAlert>
              </div>
            ) : null}

            {sortedJobs.length === 0 ? (
              <p className="mt-4 text-xs text-[#858e9e]">
                No bot sync jobs recorded for this application yet.
              </p>
            ) : (
              <ul className="mt-4 space-y-2.5">
                {sortedJobs.map((job) => (
                  <li
                    key={job.id}
                    className="rounded-lg border border-[#232732] bg-[#171a21]/70 p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[#f3f4f6]">
                        {formatJobTypeLabel(job.job_type)}
                      </span>
                      <BotSyncBadge status={job.status} hasError={Boolean(job.last_error)} />
                    </div>

                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-[#858e9e]">
                      <span>
                        Attempts {job.attempts}/{job.max_attempts}
                      </span>
                      <TimestampText
                        iso={job.completed_at || job.updated_at || job.created_at}
                        mode="relative"
                      />
                    </div>

                    {job.discord_thread_id ? (
                      <div className="mt-1.5 flex items-center gap-1.5 font-mono text-[10px] text-[#9aa3b2]">
                        <span>Thread:</span>
                        <CopyIdButton value={job.discord_thread_id} label="Interview Thread ID" />
                      </div>
                    ) : null}

                    {job.last_error ? (
                      <div
                        className={`mt-2.5 flex items-start gap-2 rounded-md border px-2.5 py-2 text-[11px] leading-relaxed ${
                          job.status === "FAILED"
                            ? "border-[#d94f56]/35 bg-[#d94f56]/10 text-[#e69ca0]"
                            : "border-[#d99a2b]/30 bg-[#d99a2b]/10 text-[#ecc97e]"
                        }`}
                      >
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span className="break-words">{job.last_error}</span>
                      </div>
                    ) : null}

                    {job.status === "FAILED" ? (
                      <button
                        type="button"
                        onClick={() => void handleRetryJob(job.id)}
                        disabled={retryingJobId !== null}
                        className="mt-2.5 inline-flex min-h-[38px] items-center gap-1.5 rounded-md border border-[#343b4a] bg-[#111318] px-2.5 py-1 text-[11px] font-medium text-[#f3f4f6] transition-colors hover:bg-[#1e222b] disabled:opacity-50 sm:min-h-0"
                      >
                        {retryingJobId === job.id ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <RotateCcw className="h-3 w-3" aria-hidden="true" />
                        )}
                        <span>Retry Job</span>
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Private Staff Notes Panel */}
          <section className="dossier-card p-5">
            <div className="border-b border-[#232732] pb-3.5">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#e7b455]">
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Private — never visible to applicants</span>
              </div>
              <h2 className="mt-1.5 text-base font-semibold text-[#f3f4f6]">Staff Notes</h2>
              <p className="mt-0.5 text-[11px] text-[#858e9e]">
                Notes are permanent and cannot be edited or deleted once posted.
              </p>
            </div>

            {sortedNotes.length > 0 ? (
              <ul className="mt-4 space-y-2.5">
                {sortedNotes.map((note) => (
                  <li
                    key={note.id}
                    className="rounded-lg border border-[#232732] bg-[#171a21]/70 p-3"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-medium text-[#f3f4f6]">@{note.author_username}</span>
                      <TimestampText
                        iso={note.created_at}
                        mode="relative"
                        className="font-mono text-[10px] text-[#858e9e]"
                      />
                    </div>
                    <p className="mt-1.5 whitespace-pre-wrap break-words text-xs leading-relaxed text-[#c6ccd6]">
                      {note.body}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-4 text-xs text-[#858e9e]">No internal notes yet.</p>
            )}

            <form onSubmit={handleAddNote} className="mt-4 space-y-2.5 border-t border-[#232732] pt-4">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="staff-note-input"
                  className="text-[11px] font-medium uppercase tracking-wider text-[#858e9e]"
                >
                  Add Internal Note
                </label>
                <span
                  className={`font-mono text-[10px] ${
                    noteCleanedLen > APPLICATION_FIELD_LIMITS.noteBody.max
                      ? "text-[#e6787d]"
                      : "text-[#858e9e]"
                  }`}
                >
                  {noteCleanedLen} / {APPLICATION_FIELD_LIMITS.noteBody.max}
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
                placeholder="Background checks, impressions, or handoff notes… (Ctrl+Enter to submit)"
                className={`dossier-input resize-y text-base sm:text-xs ${noteError ? "dossier-input-error" : ""}`}
              />
              {noteError ? <p className="text-xs text-[#e6787d]">{noteError}</p> : null}
              <button
                type="submit"
                disabled={
                  noteSubmitting ||
                  noteCleanedLen < APPLICATION_FIELD_LIMITS.noteBody.min ||
                  noteCleanedLen > APPLICATION_FIELD_LIMITS.noteBody.max
                }
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-lg border border-[#343b4a] bg-[#f3f4f6] px-3 py-2 text-xs font-semibold text-[#0a0b0e] transition-colors hover:bg-[#e5e7eb] disabled:cursor-not-allowed disabled:opacity-45 sm:min-h-[36px]"
              >
                {noteSubmitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                <span>Add Note</span>
              </button>
            </form>
          </section>

          {/* Audit Timeline */}
          <section className="dossier-card p-5">
            <div className="border-b border-[#232732] pb-3.5">
              <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#858e9e]">
                Immutable Ledger
              </p>
              <h2 className="mt-1 text-base font-semibold text-[#f3f4f6]">Audit Timeline</h2>
            </div>

            {sortedActions.length === 0 ? (
              <p className="mt-4 text-xs text-[#858e9e]">No audit events recorded yet.</p>
            ) : (
              <ol className="mt-4 space-y-4 border-l border-[#232732] pl-4">
                {sortedActions.map((action) => {
                  const roleMeta = extractRoleMetadata(action);
                  return (
                    <li key={action.id} className="relative">
                      <span
                        className="absolute -left-[21px] top-1.5 h-2 w-2 rounded-full border border-[#0a0b0e] bg-[#858e9e]"
                        aria-hidden="true"
                      />
                      <div className="text-xs font-medium text-[#f3f4f6]">
                        {formatStaffActionLabel(action.action)}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] text-[#858e9e]">
                        <span>{action.staff_username ? `@${action.staff_username}` : action.staff_id}</span>
                        <span>·</span>
                        <TimestampText iso={action.created_at} mode="relative" className="font-mono" />
                      </div>
                      {roleMeta ? (
                        <div className="mt-1.5 inline-block rounded border border-[#232732] bg-[#171a21] px-2 py-0.5 font-mono text-[10px] text-[#9aa3b2]">
                          Role: {roleMeta}
                        </div>
                      ) : null}
                      {action.reason ? (
                        <p className="mt-1.5 whitespace-pre-wrap break-words rounded border border-[#232732] bg-[#171a21]/60 px-2.5 py-1.5 text-[11px] leading-relaxed text-[#9aa3b2]">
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
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#34a874]/30 bg-[#34a874]/10 px-3 py-2.5 text-xs">
        <span className="inline-flex items-center gap-1.5 font-medium text-[#7fd1aa]">
          <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Interview Thread Active</span>
        </span>
        <CopyIdButton value={interviewThreadId} label="Interview Thread ID" />
      </div>
    );
  }

  if (activeInterviewJob) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-lg border border-[#d99a2b]/30 bg-[#d99a2b]/10 px-3 py-2.5 text-xs">
        <span className="inline-flex items-center gap-1.5 font-medium text-[#e7b455]">
          <Clock className="h-3.5 w-3.5 animate-pulse" aria-hidden="true" />
          <span>Interview Thread Queued</span>
        </span>
        <BotSyncBadge status={activeInterviewJob.status} />
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={onOpen}
      disabled={disabled}
      className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-[#232732] bg-[#171a21] px-4 py-2 text-xs font-medium text-[#f3f4f6] transition-colors hover:border-[#343b4a] hover:bg-[#1e232e] disabled:cursor-not-allowed disabled:opacity-45 sm:min-h-[38px]"
    >
      {busy ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      ) : (
        <MessageSquare className="h-3.5 w-3.5 text-[#9aa3b2]" aria-hidden="true" />
      )}
      <span>Open Interview Thread</span>
    </button>
  );
}
