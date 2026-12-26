"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  FileText,
  History,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import {
  CK_AGREEMENT_ACKNOWLEDGMENT,
  CK_AGREEMENT_CLAUSES,
  CK_AGREEMENT_INTRO,
  CK_AGREEMENT_LEAD_IN,
  CK_AGREEMENT_TITLE,
} from "@/lib/agreement";
import { formatAgreementVersion } from "@/lib/formatting";
import type {
  ApiErrorResponse,
  ApplicantApplicationView,
  ApplicationMeResponse,
  DraftApplicationInput,
  SessionUser,
  SubmitApplicationResponse,
} from "@/lib/types";
import {
  APPLICATION_FIELD_LIMITS,
  normalizeForCompare,
  normalizeInput,
  submitApplicationSchema,
} from "@/lib/validation";
import { DiscordMark } from "./DiscordMark";
import { InlineAlert } from "./InlineAlert";
import { SkeletonList } from "./SkeletonList";
import { StatusBadge } from "./StatusBadge";
import { TimestampText } from "./TimestampText";
import { useToast } from "./ToastProvider";

interface ApplyPortalClientProps {
  initialUser: SessionUser | null;
  factionName: string;
  initialAgreementVersion: string;
}

interface FormState {
  characterName: string;
  characterAge: string;
  oocAge: string;
  factionExperience: string;
  applicationReason: string;
  recruiter: string;
  serverExperience: string;
  characterSuitability: string;
  signature: string;
  agreementAccepted: boolean;
}

type FieldErrorMap = Partial<Record<keyof FormState, string>>;

interface LocalDraftPayload {
  characterName?: string;
  characterAge?: string;
  oocAge?: string;
  factionExperience?: string;
  applicationReason?: string;
  recruiter?: string;
  serverExperience?: string;
  characterSuitability?: string;
}

const EMPTY_FORM: FormState = {
  characterName: "",
  characterAge: "",
  oocAge: "",
  factionExperience: "",
  applicationReason: "",
  recruiter: "",
  serverExperience: "",
  characterSuitability: "",
  signature: "",
  agreementAccepted: false,
};

const FIELD_DOM_IDS: Record<keyof FormState, string> = {
  characterName: "field-character-name",
  characterAge: "field-character-age",
  oocAge: "field-ooc-age",
  factionExperience: "field-faction-experience",
  applicationReason: "field-application-reason",
  recruiter: "field-recruiter",
  serverExperience: "field-server-experience",
  characterSuitability: "field-character-suitability",
  signature: "field-signature",
  agreementAccepted: "field-agreement-accepted",
};

function getSafeInviteUrl(): string | null {
  const raw = process.env.NEXT_PUBLIC_DISCORD_INVITE_URL?.trim();
  return raw && raw.startsWith("https://") ? raw : null;
}

function localDraftKey(userId: string): string {
  return `fp_draft_v1:${userId}`;
}

function readLocalDraft(userId: string): LocalDraftPayload {
  try {
    const raw = window.localStorage.getItem(localDraftKey(userId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== "object" || parsed === null) return {};
    const record = parsed as Record<string, unknown>;
    return {
      characterName: typeof record.characterName === "string" ? record.characterName : "",
      characterAge: typeof record.characterAge === "string" ? record.characterAge : "",
      oocAge: typeof record.oocAge === "string" ? record.oocAge : "",
      factionExperience:
        typeof record.factionExperience === "string" ? record.factionExperience : "",
      applicationReason:
        typeof record.applicationReason === "string" ? record.applicationReason : "",
      recruiter: typeof record.recruiter === "string" ? record.recruiter : "",
      serverExperience:
        typeof record.serverExperience === "string" ? record.serverExperience : "",
      characterSuitability:
        typeof record.characterSuitability === "string" ? record.characterSuitability : "",
    };
  } catch {
    return {};
  }
}

function writeLocalDraft(userId: string, payload: LocalDraftPayload): void {
  try {
    window.localStorage.setItem(localDraftKey(userId), JSON.stringify(payload));
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

function removeLocalDraft(userId: string): void {
  try {
    window.localStorage.removeItem(localDraftKey(userId));
  } catch {
    // Ignore storage errors.
  }
}

function shortId(id: string): string {
  return id.slice(0, 8).toUpperCase();
}

function LengthCounter({
  value,
  min,
  max,
  multiline = false,
}: {
  value: string;
  min: number;
  max: number;
  multiline?: boolean;
}) {
  const len = normalizeInput(value, { allowNewlines: multiline }).length;
  const tooLong = len > max;
  const meetsMin = len >= min;
  return (
    <span
      className={`font-mono text-[11px] tabular-nums ${
        tooLong
          ? "text-[#e6787d]"
          : len > 0 && !meetsMin
            ? "text-[#e7b455]"
            : meetsMin
              ? "text-[#59c191]"
              : "text-[#858e9e]"
      }`}
    >
      {len} / {max}
      {len > 0 && !meetsMin ? ` (min ${min})` : ""}
    </span>
  );
}

export function ApplyPortalClient({
  initialUser,
  factionName,
  initialAgreementVersion,
}: ApplyPortalClientProps) {
  const { showToast } = useToast();
  const [user, setUser] = useState<SessionUser | null>(initialUser);
  const [loading, setLoading] = useState(Boolean(initialUser));
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const [isGuildMember, setIsGuildMember] = useState(initialUser?.isGuildMember ?? false);
  const [recruitmentOpen, setRecruitmentOpen] = useState(true);
  const [recruitmentClosedMessage, setRecruitmentClosedMessage] = useState<string | null>(null);
  const [blockedReason, setBlockedReason] = useState<string | null>(null);
  const [cooldownUntil, setCooldownUntil] = useState<string | null>(null);
  const [activeApplication, setActiveApplication] = useState<ApplicantApplicationView | null>(null);
  const [pastApplications, setPastApplications] = useState<ApplicantApplicationView[]>([]);
  const [agreementVersion, setAgreementVersion] = useState(initialAgreementVersion);

  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [fieldErrors, setFieldErrors] = useState<FieldErrorMap>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [clearingDraft, setClearingDraft] = useState(false);
  const [confirmClearDraft, setConfirmClearDraft] = useState(false);
  const [expandedPastIds, setExpandedPastIds] = useState<Record<string, boolean>>({});

  const [draftState, setDraftState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [draftSavedAt, setDraftSavedAt] = useState<string | null>(null);

  const hydratedForUserRef = useRef<string | null>(null);
  const lastSavedDbSnapshotRef = useRef<string>("");
  const userEditedRef = useRef(false);

  const inviteUrl = getSafeInviteUrl();

  const buildDraftPayload = useCallback(
    (state: FormState): DraftApplicationInput => ({
      characterName: state.characterName,
      characterAge: state.characterAge,
      oocAge: state.oocAge,
      factionExperience: state.factionExperience,
      applicationReason: state.applicationReason,
      recruiter: state.recruiter,
      serverExperience: state.serverExperience,
      characterSuitability: state.characterSuitability,
    }),
    [],
  );

  const fetchPortalState = useCallback(
    async (options?: { silent?: boolean; hydrateDraft?: boolean; notify?: boolean }) => {
      if (!user) return;
      if (options?.silent) setRefreshing(true);
      else setLoading(true);
      setLoadError(null);

      try {
        const res = await fetch("/api/applications/me", {
          cache: "no-store",
          credentials: "same-origin",
        });

        if (res.status === 401) {
          setUser(null);
          return;
        }

        if (!res.ok) {
          const payload = (await res.json().catch(() => null)) as ApiErrorResponse | null;
          setLoadError(payload?.error || "Failed to load your application status.");
          return;
        }

        const data = (await res.json()) as ApplicationMeResponse;
        if (data.hasFactionRole) {
          window.location.replace("/roles");
          return;
        }
        setActiveApplication(data.activeApplication);
        setPastApplications(data.pastApplications);
        setAgreementVersion(data.agreementVersion);
        setIsGuildMember(data.isGuildMember);
        setRecruitmentOpen(data.recruitmentOpen ?? true);
        setRecruitmentClosedMessage(data.recruitmentClosedMessage ?? null);
        setBlockedReason(data.blockedReason ?? null);
        setCooldownUntil(data.cooldownUntil ?? null);

        if (
          (options?.hydrateDraft ?? true) &&
          !data.activeApplication &&
          hydratedForUserRef.current !== user.userId
        ) {
          const localDraft = readLocalDraft(user.userId);
          // Prefer server draft values when present; fall back gracefully to localStorage for older 4-field backends.
          const serverDraft = data.draft;
          const nextForm: FormState = {
            characterName: serverDraft?.character_name || localDraft.characterName || "",
            characterAge:
              serverDraft?.character_age !== null && serverDraft?.character_age !== undefined
                ? String(serverDraft.character_age)
                : (localDraft.characterAge ?? ""),
            oocAge:
              serverDraft?.ooc_age !== null && serverDraft?.ooc_age !== undefined
                ? String(serverDraft.ooc_age)
                : (localDraft.oocAge ?? ""),
            factionExperience: serverDraft?.faction_experience || localDraft.factionExperience || "",
            applicationReason: serverDraft?.application_reason || localDraft.applicationReason || "",
            recruiter: serverDraft?.recruiter || localDraft.recruiter || "",
            serverExperience: serverDraft?.server_experience || localDraft.serverExperience || "",
            characterSuitability:
              serverDraft?.character_suitability || localDraft.characterSuitability || "",
            signature: "",
            agreementAccepted: false,
          };
          setForm(nextForm);
          lastSavedDbSnapshotRef.current = JSON.stringify(buildDraftPayload(nextForm));
          userEditedRef.current = false;
          hydratedForUserRef.current = user.userId;

          if (serverDraft?.updated_at) {
            setDraftState("saved");
            setDraftSavedAt(serverDraft.updated_at);
          }
        }
        if (options?.notify) showToast("Application status refreshed.", "info");
      } catch {
        setLoadError("Network error while loading your dossier. Please try again.");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [user, buildDraftPayload, showToast],
  );

  useEffect(() => {
    if (user) {
      void fetchPortalState({ hydrateDraft: true });
    }
  }, [user, fetchPortalState]);

  const currentDraftSnapshot = useMemo(
    () => JSON.stringify(buildDraftPayload(form)),
    [form, buildDraftPayload],
  );

  const isDirtyUnsaved = useMemo(() => {
    if (!user || activeApplication || !isGuildMember || !recruitmentOpen || blockedReason || cooldownUntil) {
      return false;
    }
    if (hydratedForUserRef.current !== user.userId) return false;
    if (!userEditedRef.current) return false;
    return draftState === "saving" || draftState === "error" || currentDraftSnapshot !== lastSavedDbSnapshotRef.current;
  }, [
    user,
    activeApplication,
    isGuildMember,
    recruitmentOpen,
    blockedReason,
    cooldownUntil,
    draftState,
    currentDraftSnapshot,
  ]);

  // Warn before closing tab if changes haven't finished syncing.
  useEffect(() => {
    if (!isDirtyUnsaved) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [isDirtyUnsaved]);

  // Debounced localStorage backup (~300ms) for all 8 fields.
  useEffect(() => {
    if (!user || activeApplication || !isGuildMember) return;
    if (hydratedForUserRef.current !== user.userId) return;
    if (!userEditedRef.current) return;

    const timer = window.setTimeout(() => {
      writeLocalDraft(user.userId, {
        characterName: form.characterName,
        characterAge: form.characterAge,
        oocAge: form.oocAge,
        factionExperience: form.factionExperience,
        applicationReason: form.applicationReason,
        recruiter: form.recruiter,
        serverExperience: form.serverExperience,
        characterSuitability: form.characterSuitability,
      });
    }, 300);

    return () => window.clearTimeout(timer);
  }, [user, activeApplication, isGuildMember, form]);

  // Debounced auto-save for all 8 fields to Supabase (/api/applications/draft).
  useEffect(() => {
    if (!user || activeApplication || !isGuildMember || submitting || clearingDraft) return;
    if (hydratedForUserRef.current !== user.userId) return;
    if (!userEditedRef.current) return;
    if (currentDraftSnapshot === lastSavedDbSnapshotRef.current) return;

    const timer = window.setTimeout(async () => {
      setDraftState("saving");
      try {
        const res = await fetch("/api/applications/draft", {
          method: "PUT",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: currentDraftSnapshot,
        });
        if (!res.ok) {
          setDraftState("error");
          return;
        }
        const payload = (await res.json()) as { draft?: { updated_at?: string } | null };
        lastSavedDbSnapshotRef.current = currentDraftSnapshot;
        setDraftState("saved");
        setDraftSavedAt(payload.draft?.updated_at ?? new Date().toISOString());
      } catch {
        setDraftState("error");
      }
    }, 700);

    return () => window.clearTimeout(timer);
  }, [
    user,
    activeApplication,
    isGuildMember,
    submitting,
    clearingDraft,
    currentDraftSnapshot,
  ]);

  const updateField = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    if (key !== "signature" && key !== "agreementAccepted") {
      userEditedRef.current = true;
    }
    setForm((prev) => ({ ...prev, [key]: value }));
    if (fieldErrors[key]) {
      setFieldErrors((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
    if (submitError) setSubmitError(null);
  };

  const signatureCheck = useMemo(() => {
    const cleanedName = normalizeInput(form.characterName, { allowNewlines: false });
    const cleanedSig = normalizeInput(form.signature, { allowNewlines: false });
    if (!cleanedName) {
      return { state: "need_name" as const, expected: "" };
    }
    if (!cleanedSig) {
      return { state: "empty" as const, expected: cleanedName };
    }
    if (normalizeForCompare(cleanedSig) === normalizeForCompare(cleanedName)) {
      return { state: "match" as const, expected: cleanedName };
    }
    return { state: "mismatch" as const, expected: cleanedName };
  }, [form.characterName, form.signature]);

  // Section completion progress for the compact sticky bar.
  const sectionProgress = useMemo(() => {
    const charAge = Number(form.characterAge);
    const oocAge = Number(form.oocAge);
    const sec1Done =
      normalizeInput(form.characterName, { allowNewlines: false }).length >=
        APPLICATION_FIELD_LIMITS.characterName.min &&
      /^\d+$/.test(form.characterAge.trim()) &&
      charAge >= APPLICATION_FIELD_LIMITS.characterAge.min &&
      charAge <= APPLICATION_FIELD_LIMITS.characterAge.max &&
      /^\d+$/.test(form.oocAge.trim()) &&
      oocAge >= APPLICATION_FIELD_LIMITS.oocAge.min &&
      oocAge <= APPLICATION_FIELD_LIMITS.oocAge.max;

    const sec2Done =
      normalizeInput(form.factionExperience).length >= APPLICATION_FIELD_LIMITS.factionExperience.min &&
      normalizeInput(form.applicationReason).length >= APPLICATION_FIELD_LIMITS.applicationReason.min &&
      normalizeInput(form.recruiter, { allowNewlines: false }).length >= APPLICATION_FIELD_LIMITS.recruiter.min &&
      normalizeInput(form.serverExperience, { allowNewlines: false }).length >= APPLICATION_FIELD_LIMITS.serverExperience.min &&
      normalizeInput(form.characterSuitability).length >= APPLICATION_FIELD_LIMITS.characterSuitability.min;

    const sec3Done = form.agreementAccepted && signatureCheck.state === "match";
    return { sec1Done, sec2Done, sec3Done };
  }, [form, signatureCheck.state]);

  const handleClearDraft = async () => {
    if (!user || clearingDraft || submitting) return;
    setClearingDraft(true);
    setSubmitError(null);
    try {
      const res = await fetch("/api/applications/draft", {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        showToast(payload?.error || "Could not clear saved draft.", "error");
        return;
      }
      removeLocalDraft(user.userId);
      userEditedRef.current = false;
      lastSavedDbSnapshotRef.current = JSON.stringify(buildDraftPayload(EMPTY_FORM));
      setForm(EMPTY_FORM);
      setFieldErrors({});
      setDraftState("idle");
      setDraftSavedAt(null);
      setConfirmClearDraft(false);
      showToast("Draft cleared.", "info");
    } catch {
      showToast("Network error while clearing draft.", "error");
    } finally {
      setClearingDraft(false);
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!user || submitting) return;

    setSubmitError(null);

    const parsed = submitApplicationSchema.safeParse({
      characterName: form.characterName,
      characterAge: form.characterAge,
      oocAge: form.oocAge,
      factionExperience: form.factionExperience,
      applicationReason: form.applicationReason,
      recruiter: form.recruiter,
      serverExperience: form.serverExperience,
      characterSuitability: form.characterSuitability,
      signature: form.signature,
      agreementAccepted: form.agreementAccepted,
    });

    if (!parsed.success) {
      const nextErrors: FieldErrorMap = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0] as keyof FormState | undefined;
        if (field && !nextErrors[field]) {
          nextErrors[field] = issue.message;
        }
      }
      setFieldErrors(nextErrors);
      const firstKey = Object.keys(nextErrors)[0] as keyof FormState | undefined;
      if (firstKey) {
        const el = document.getElementById(FIELD_DOM_IDS[firstKey]);
        el?.scrollIntoView({ behavior: "smooth", block: "center" });
        el?.focus({ preventScroll: true });
      }
      setSubmitError("Please fix the highlighted fields before submitting your dossier.");
      showToast("Fix highlighted fields before submitting.", "error");
      return;
    }

    setFieldErrors({});
    setSubmitting(true);
    try {
      const res = await fetch("/api/applications/submit", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });

      if (res.status === 401) {
        setUser(null);
        return;
      }

      if (res.status === 409) {
        showToast("You already have an active pending application.", "info");
        await fetchPortalState({ silent: true, hydrateDraft: false });
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }

      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        if (res.status === 403 && payload?.code === "NOT_GUILD_MEMBER") {
          setIsGuildMember(false);
        }
        const msg = payload?.error || "Submission failed. Please check your answers and try again.";
        setSubmitError(msg);
        showToast(msg, "error");
        return;
      }

      const data = (await res.json()) as SubmitApplicationResponse;
      removeLocalDraft(user.userId);
      userEditedRef.current = false;
      lastSavedDbSnapshotRef.current = "";
      setForm(EMPTY_FORM);
      setDraftState("idle");
      setDraftSavedAt(null);
      setActiveApplication(data.application);
      showToast("Application submitted! Staff have been notified.", "success");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch {
      const msg = "Network error while submitting your application. Please try again.";
      setSubmitError(msg);
      showToast(msg, "error");
    } finally {
      setSubmitting(false);
    }
  };

  if (!user) {
    return (
      <section className="dossier-card mx-auto max-w-lg p-8 text-center sm:p-10">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-[#232732] bg-[#171a21] text-[#d99a2b]">
          <FileText className="h-5 w-5" aria-hidden="true" />
        </div>
        <h1 className="mt-5 text-xl font-semibold tracking-tight text-[#f3f4f6]">
          Sign in to Apply
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-[#9aa3b2]">
          Authenticate with Discord to access the {factionName} recruitment dossier, save your
          draft automatically across devices, and track your application status.
        </p>
        <div className="mt-7">
          <a
            href="/api/auth/login?next=/apply"
            className="inline-flex min-h-[44px] items-center justify-center gap-2.5 rounded-lg border border-[#343b4a] bg-[#f3f4f6] px-5 py-2.5 text-sm font-semibold text-[#0a0b0e] transition-colors hover:bg-[#e5e7eb]"
          >
            <DiscordMark className="h-4 w-4" />
            <span>Sign in with Discord</span>
          </a>
        </div>
        <p className="mt-4 font-mono text-[11px] text-[#858e9e]">
          READS IDENTITY &amp; SERVER MEMBERSHIP ONLY
        </p>
      </section>
    );
  }

  if (loading) {
    return (
      <div className="dossier-card p-6">
        <SkeletonList rows={6} />
      </div>
    );
  }

  if (loadError) {
    return (
      <section className="dossier-card mx-auto max-w-lg p-8 text-center">
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-[#d94f56]/35 bg-[#d94f56]/10 text-[#e6787d]">
          <AlertCircle className="h-5 w-5" aria-hidden="true" />
        </div>
        <h1 className="mt-4 text-lg font-semibold text-[#f3f4f6]">Unable to Load Dossier</h1>
        <p className="mt-2 text-sm text-[#9aa3b2]">{loadError}</p>
        <button
          type="button"
          onClick={() => void fetchPortalState({ hydrateDraft: true })}
          className="mt-6 inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#343b4a] bg-[#f3f4f6] px-4 py-2 text-sm font-semibold text-[#0a0b0e] transition-colors hover:bg-[#e5e7eb]"
        >
          <RefreshCw className="h-4 w-4" />
          <span>Retry</span>
        </button>
      </section>
    );
  }

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[#858e9e]">
            Applicant Portal · Agreement {formatAgreementVersion(agreementVersion)}
          </p>
          <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-[#f3f4f6] sm:text-3xl">
            {activeApplication ? "Application Status" : "Recruitment Dossier"}
          </h1>
        </div>
        <button
          type="button"
          onClick={() => void fetchPortalState({ silent: true, hydrateDraft: false, notify: true })}
          disabled={refreshing}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#232732] bg-[#111318] px-3.5 py-2 text-xs font-medium text-[#9aa3b2] transition-colors hover:border-[#343b4a] hover:text-[#f3f4f6] disabled:opacity-50 sm:min-h-0"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} aria-hidden="true" />
          <span>Refresh Status</span>
        </button>
      </header>

      {!isGuildMember ? (
        <section className="dossier-card border-[#d99a2b]/35 bg-[#111318] p-6 sm:p-8">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#d99a2b]/35 bg-[#d99a2b]/10 text-[#e7b455]">
              <AlertTriangle className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-lg font-semibold text-[#f3f4f6]">
                Join the Discord Server First
              </h2>
              <p className="mt-1.5 text-sm leading-relaxed text-[#9aa3b2]">
                Your Discord account (<span className="font-mono text-[#f3f4f6]">@{user.username}</span>)
                is not currently a member of the {factionName} Discord server. Please join the
                server before submitting an application, then refresh your membership status.
              </p>
              <div className="mt-5 flex flex-wrap items-center gap-3">
                {inviteUrl ? (
                  <a
                    href={inviteUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#343b4a] bg-[#f3f4f6] px-4 py-2 text-sm font-semibold text-[#0a0b0e] hover:bg-[#e5e7eb]"
                  >
                    <span>Join Discord</span>
                    <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  </a>
                ) : null}
                <button
                  type="button"
                  onClick={() => void fetchPortalState({ silent: true, hydrateDraft: true })}
                  disabled={refreshing}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#343b4a] bg-[#171a21] px-4 py-2 text-sm font-medium text-[#f3f4f6] transition-colors hover:bg-[#1e222b] disabled:opacity-50"
                >
                  <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
                  <span>Refresh Status</span>
                </button>
              </div>
            </div>
          </div>
        </section>
      ) : activeApplication ? (
        <ActiveApplicationTracker application={activeApplication} />
      ) : blockedReason ? (
        <section className="dossier-card border-[#d94f56]/40 bg-[#111318] p-8">
          <div className="flex items-start gap-4">
            <ShieldAlert className="mt-0.5 h-6 w-6 shrink-0 text-[#e6787d]" aria-hidden="true" />
            <div>
              <h2 className="text-lg font-semibold text-[#f3f4f6]">Unable to Apply</h2>
              <p className="mt-1.5 text-sm leading-relaxed text-[#9aa3b2]">
                Your account is currently blocked from submitting an application: {blockedReason}
              </p>
            </div>
          </div>
        </section>
      ) : !recruitmentOpen ? (
        <section className="dossier-card border-[#d99a2b]/35 bg-[#111318] p-8">
          <div className="flex items-start gap-4">
            <Clock className="mt-0.5 h-6 w-6 shrink-0 text-[#e7b455]" aria-hidden="true" />
            <div>
              <h2 className="text-lg font-semibold text-[#f3f4f6]">Recruitment is Currently Closed</h2>
              <p className="mt-1.5 text-sm leading-relaxed text-[#9aa3b2]">
                {recruitmentClosedMessage ||
                  "Applications are temporarily paused. Please check back later."}
              </p>
            </div>
          </div>
        </section>
      ) : cooldownUntil ? (
        <section className="dossier-card border-[#d99a2b]/35 bg-[#111318] p-8">
          <div className="flex items-start gap-4">
            <Clock className="mt-0.5 h-6 w-6 shrink-0 text-[#e7b455]" aria-hidden="true" />
            <div>
              <h2 className="text-lg font-semibold text-[#f3f4f6]">Reapply Cooldown Active</h2>
              <p className="mt-1.5 text-sm leading-relaxed text-[#9aa3b2]">
                You can submit a new application{" "}
                <TimestampText iso={cooldownUntil} mode="relative" /> (
                <TimestampText iso={cooldownUntil} mode="datetime" />).
              </p>
            </div>
          </div>
        </section>
      ) : (
        <form onSubmit={handleSubmit} noValidate className="space-y-6">
          {/* Sticky Section Progress + Draft Status Strip */}
          <div className="sticky top-16 z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#232732] bg-[#111318]/95 px-4 py-2.5 backdrop-blur-md">
            <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
              {(
                [
                  { href: "#sec-identity", label: "01 Identity", done: sectionProgress.sec1Done },
                  { href: "#sec-questionnaire", label: "02 Form", done: sectionProgress.sec2Done },
                  { href: "#sec-agreement", label: "03 Sign", done: sectionProgress.sec3Done },
                ] as const
              ).map((step) => (
                <a
                  key={step.href}
                  href={step.href}
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 transition-colors ${
                    step.done
                      ? "border-[#34a874]/40 bg-[#34a874]/12 text-[#7fd1aa]"
                      : "border-[#232732] bg-[#171a21] text-[#858e9e] hover:text-[#f3f4f6]"
                  }`}
                >
                  {step.done ? <Check className="h-3 w-3" aria-hidden="true" /> : null}
                  <span>{step.label}</span>
                </a>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1.5 text-xs text-[#9aa3b2]">
                {draftState === "saving" ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#d99a2b]" />
                    <span>Saving…</span>
                  </>
                ) : draftState === "saved" ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#59c191]" />
                    <span>
                      Draft synced
                      {draftSavedAt ? (
                        <span className="hidden text-[#858e9e] sm:inline">
                          {" "}
                          · <TimestampText iso={draftSavedAt} mode="relative" />
                        </span>
                      ) : null}
                    </span>
                  </>
                ) : draftState === "error" ? (
                  <>
                    <AlertCircle className="h-3.5 w-3.5 text-[#e6787d]" />
                    <span className="text-[#e6787d]">Saved locally</span>
                  </>
                ) : (
                  <span className="hidden text-[#858e9e] sm:inline">Auto-saves all fields</span>
                )}
              </div>

              {confirmClearDraft ? (
                <div className="inline-flex items-center gap-1.5 rounded-lg border border-[#b43b40]/50 bg-[#b43b40]/15 px-2.5 py-1 text-xs">
                  <button
                    type="button"
                    onClick={() => void handleClearDraft()}
                    disabled={clearingDraft}
                    className="font-semibold text-[#f3f4f6] hover:underline disabled:opacity-50"
                  >
                    {clearingDraft ? "Clearing…" : "Confirm Clear"}
                  </button>
                  <span className="text-[#858e9e]">·</span>
                  <button
                    type="button"
                    disabled={clearingDraft}
                    onClick={() => setConfirmClearDraft(false)}
                    className="text-[#9aa3b2] hover:text-[#f3f4f6]"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClearDraft(true)}
                  disabled={clearingDraft || submitting}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#232732] bg-[#171a21] px-2.5 py-1 text-xs font-medium text-[#9aa3b2] transition-colors hover:border-[#d94f56]/40 hover:text-[#e6787d] disabled:opacity-50 sm:min-h-0"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Clear Draft</span>
                </button>
              )}
            </div>
          </div>

          {/* Section 1: Character Identity */}
          <section id="sec-identity" className="dossier-card scroll-mt-32 p-5 sm:p-7">
            <div className="mb-5 border-b border-[#232732] pb-4">
              <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#858e9e]">
                01 / Identity
              </p>
              <h2 className="mt-1 text-lg font-semibold text-[#f3f4f6]">Character &amp; Age</h2>
            </div>

            <div className="grid gap-5 sm:grid-cols-4">
              <div className="sm:col-span-2">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label
                    htmlFor={FIELD_DOM_IDS.characterName}
                    className="text-xs font-medium text-[#f3f4f6]"
                  >
                    Character Name <span className="text-[#e6787d]">*</span>
                  </label>
                  <LengthCounter
                    value={form.characterName}
                    min={APPLICATION_FIELD_LIMITS.characterName.min}
                    max={APPLICATION_FIELD_LIMITS.characterName.max}
                  />
                </div>
                <input
                  id={FIELD_DOM_IDS.characterName}
                  type="text"
                  autoComplete="name"
                  maxLength={APPLICATION_FIELD_LIMITS.characterName.max + 10}
                  value={form.characterName}
                  onChange={(e) => updateField("characterName", e.target.value)}
                  disabled={submitting}
                  placeholder="First Last"
                  className={`dossier-input min-h-[44px] sm:min-h-0 ${fieldErrors.characterName ? "dossier-input-error" : ""}`}
                />
                {fieldErrors.characterName ? (
                  <p className="mt-1.5 text-xs text-[#e6787d]">{fieldErrors.characterName}</p>
                ) : null}
              </div>

              <div>
                <label
                  htmlFor={FIELD_DOM_IDS.characterAge}
                  className="mb-1.5 block text-xs font-medium text-[#f3f4f6]"
                >
                  IC Age <span className="text-[#e6787d]">*</span>
                </label>
                <input
                  id={FIELD_DOM_IDS.characterAge}
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={3}
                  value={form.characterAge}
                  onChange={(e) =>
                    updateField("characterAge", e.target.value.replace(/[^\d]/g, ""))
                  }
                  disabled={submitting}
                  placeholder="18–99"
                  className={`dossier-input min-h-[44px] font-mono sm:min-h-0 ${fieldErrors.characterAge ? "dossier-input-error" : ""}`}
                />
                {fieldErrors.characterAge ? (
                  <p className="mt-1.5 text-xs text-[#e6787d]">{fieldErrors.characterAge}</p>
                ) : (
                  <p className="mt-1.5 font-mono text-[11px] text-[#858e9e]">Range 18–99</p>
                )}
              </div>

              <div>
                <label
                  htmlFor={FIELD_DOM_IDS.oocAge}
                  className="mb-1.5 block text-xs font-medium text-[#f3f4f6]"
                >
                  OOC Age <span className="text-[#e6787d]">*</span>
                </label>
                <input
                  id={FIELD_DOM_IDS.oocAge}
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={3}
                  value={form.oocAge}
                  onChange={(e) => updateField("oocAge", e.target.value.replace(/[^\d]/g, ""))}
                  disabled={submitting}
                  placeholder="16–99"
                  className={`dossier-input min-h-[44px] font-mono sm:min-h-0 ${fieldErrors.oocAge ? "dossier-input-error" : ""}`}
                />
                {fieldErrors.oocAge ? (
                  <p className="mt-1.5 text-xs text-[#e6787d]">{fieldErrors.oocAge}</p>
                ) : (
                  <p className="mt-1.5 font-mono text-[11px] text-[#858e9e]">Range 16–99</p>
                )}
              </div>
            </div>
          </section>

          {/* Section 2: Roleplay Questionnaire */}
          <section id="sec-questionnaire" className="dossier-card scroll-mt-32 p-5 sm:p-7">
            <div className="mb-5 border-b border-[#232732] pb-4">
              <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#858e9e]">
                02 / Questionnaire
              </p>
              <h2 className="mt-1 text-lg font-semibold text-[#f3f4f6]">
                Experience &amp; Suitability
              </h2>
            </div>

            <div className="space-y-5">
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label
                    htmlFor={FIELD_DOM_IDS.factionExperience}
                    className="text-xs font-medium text-[#f3f4f6]"
                  >
                    Previous Faction / Gang Experience <span className="text-[#e6787d]">*</span>
                  </label>
                  <LengthCounter
                    value={form.factionExperience}
                    min={APPLICATION_FIELD_LIMITS.factionExperience.min}
                    max={APPLICATION_FIELD_LIMITS.factionExperience.max}
                    multiline
                  />
                </div>
                <textarea
                  id={FIELD_DOM_IDS.factionExperience}
                  rows={4}
                  value={form.factionExperience}
                  onChange={(e) => updateField("factionExperience", e.target.value)}
                  disabled={submitting}
                  placeholder="List past factions or gangs, roles held, or write 'None' if this is your first."
                  className={`dossier-input resize-y ${fieldErrors.factionExperience ? "dossier-input-error" : ""}`}
                />
                {fieldErrors.factionExperience ? (
                  <p className="mt-1.5 text-xs text-[#e6787d]">{fieldErrors.factionExperience}</p>
                ) : null}
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label
                    htmlFor={FIELD_DOM_IDS.applicationReason}
                    className="text-xs font-medium text-[#f3f4f6]"
                  >
                    Why do you want to join? <span className="text-[#e6787d]">*</span>
                  </label>
                  <LengthCounter
                    value={form.applicationReason}
                    min={APPLICATION_FIELD_LIMITS.applicationReason.min}
                    max={APPLICATION_FIELD_LIMITS.applicationReason.max}
                    multiline
                  />
                </div>
                <textarea
                  id={FIELD_DOM_IDS.applicationReason}
                  rows={4}
                  value={form.applicationReason}
                  onChange={(e) => updateField("applicationReason", e.target.value)}
                  disabled={submitting}
                  placeholder="Explain your motivation and what kind of roleplay story you want to build with the faction."
                  className={`dossier-input resize-y ${fieldErrors.applicationReason ? "dossier-input-error" : ""}`}
                />
                {fieldErrors.applicationReason ? (
                  <p className="mt-1.5 text-xs text-[#e6787d]">{fieldErrors.applicationReason}</p>
                ) : null}
              </div>

              <div className="grid gap-5 sm:grid-cols-2">
                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <label
                      htmlFor={FIELD_DOM_IDS.recruiter}
                      className="text-xs font-medium text-[#f3f4f6]"
                    >
                      Recruiter / Referrer <span className="text-[#e6787d]">*</span>
                    </label>
                    <LengthCounter
                      value={form.recruiter}
                      min={APPLICATION_FIELD_LIMITS.recruiter.min}
                      max={APPLICATION_FIELD_LIMITS.recruiter.max}
                    />
                  </div>
                  <input
                    id={FIELD_DOM_IDS.recruiter}
                    type="text"
                    value={form.recruiter}
                    onChange={(e) => updateField("recruiter", e.target.value)}
                    disabled={submitting}
                    placeholder="Member name, IC contact, or 'None'"
                    className={`dossier-input min-h-[44px] sm:min-h-0 ${fieldErrors.recruiter ? "dossier-input-error" : ""}`}
                  />
                  {fieldErrors.recruiter ? (
                    <p className="mt-1.5 text-xs text-[#e6787d]">{fieldErrors.recruiter}</p>
                  ) : null}
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <label
                      htmlFor={FIELD_DOM_IDS.serverExperience}
                      className="text-xs font-medium text-[#f3f4f6]"
                    >
                      Server Experience <span className="text-[#e6787d]">*</span>
                    </label>
                    <LengthCounter
                      value={form.serverExperience}
                      min={APPLICATION_FIELD_LIMITS.serverExperience.min}
                      max={APPLICATION_FIELD_LIMITS.serverExperience.max}
                    />
                  </div>
                  <input
                    id={FIELD_DOM_IDS.serverExperience}
                    type="text"
                    value={form.serverExperience}
                    onChange={(e) => updateField("serverExperience", e.target.value)}
                    disabled={submitting}
                    placeholder="How long you have played on this server"
                    className={`dossier-input min-h-[44px] sm:min-h-0 ${fieldErrors.serverExperience ? "dossier-input-error" : ""}`}
                  />
                  {fieldErrors.serverExperience ? (
                    <p className="mt-1.5 text-xs text-[#e6787d]">{fieldErrors.serverExperience}</p>
                  ) : null}
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label
                    htmlFor={FIELD_DOM_IDS.characterSuitability}
                    className="text-xs font-medium text-[#f3f4f6]"
                  >
                    Character Suitability <span className="text-[#e6787d]">*</span>
                  </label>
                  <LengthCounter
                    value={form.characterSuitability}
                    min={APPLICATION_FIELD_LIMITS.characterSuitability.min}
                    max={APPLICATION_FIELD_LIMITS.characterSuitability.max}
                    multiline
                  />
                </div>
                <textarea
                  id={FIELD_DOM_IDS.characterSuitability}
                  rows={4}
                  value={form.characterSuitability}
                  onChange={(e) => updateField("characterSuitability", e.target.value)}
                  disabled={submitting}
                  placeholder="Describe your character's background, strengths, flaws, and why they fit this faction."
                  className={`dossier-input resize-y ${fieldErrors.characterSuitability ? "dossier-input-error" : ""}`}
                />
                {fieldErrors.characterSuitability ? (
                  <p className="mt-1.5 text-xs text-[#e6787d]">{fieldErrors.characterSuitability}</p>
                ) : null}
              </div>
            </div>
          </section>

          {/* Section 3: Full 6-Clause CK Agreement */}
          <section id="sec-agreement" className="dossier-card scroll-mt-32 overflow-hidden">
            <div className="border-b border-[#232732] bg-[#14171f] px-5 py-5 sm:px-7">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#858e9e]">
                    03 / Legal Binding RP Terms
                  </p>
                  <h2 className="mt-1 text-lg font-semibold text-[#f3f4f6]">
                    {CK_AGREEMENT_TITLE}
                  </h2>
                </div>
                <span className="rounded-full border border-[#232732] bg-[#171a21] px-2.5 py-0.5 font-mono text-[11px] text-[#9aa3b2]">
                  {formatAgreementVersion(agreementVersion)}
                </span>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-[#9aa3b2]">{CK_AGREEMENT_INTRO}</p>
              <p className="mt-2 text-xs font-medium text-[#f3f4f6]">{CK_AGREEMENT_LEAD_IN}</p>
            </div>

            <div className="space-y-3 p-5 sm:p-7">
              {CK_AGREEMENT_CLAUSES.map((clause) => {
                const isMandatory = Boolean(clause.highlighted || clause.mandatory);
                if (isMandatory) {
                  return (
                    <div
                      key={clause.number}
                      className="rounded-lg border border-[#d94f56]/55 border-l-4 border-l-[#d94f56] bg-[#b43b40]/15 p-4"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <ShieldAlert
                          className="h-4 w-4 shrink-0 text-[#ef878c]"
                          aria-hidden="true"
                        />
                        <span className="font-mono text-xs font-semibold text-[#f3b5b8]">
                          CLAUSE {clause.number}
                        </span>
                        <h3 className="text-sm font-semibold text-[#f3f4f6]">{clause.title}</h3>
                        <span className="rounded border border-[#d94f56]/50 bg-[#b43b40]/35 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#ffd4d6]">
                          Mandatory
                        </span>
                      </div>
                      <p className="mt-2 text-sm leading-relaxed text-[#f7d9db]">{clause.body}</p>
                    </div>
                  );
                }

                return (
                  <div
                    key={clause.number}
                    className="rounded-lg border border-[#232732] bg-[#171a21]/70 p-4"
                  >
                    <div className="flex items-baseline gap-2.5">
                      <span className="font-mono text-xs font-medium text-[#858e9e]">
                        {String(clause.number).padStart(2, "0")}
                      </span>
                      <div className="min-w-0">
                        <h3 className="text-sm font-medium text-[#f3f4f6]">{clause.title}</h3>
                        <p className="mt-1 text-sm leading-relaxed text-[#9aa3b2]">{clause.body}</p>
                      </div>
                    </div>
                  </div>
                );
              })}

              <div className="mt-6 space-y-5 border-t border-[#232732] pt-5">
                <p className="text-xs leading-relaxed text-[#9aa3b2]">
                  {CK_AGREEMENT_ACKNOWLEDGMENT}
                </p>

                <label
                  htmlFor={FIELD_DOM_IDS.agreementAccepted}
                  className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3.5 transition-colors ${
                    form.agreementAccepted
                      ? "border-[#34a874]/45 bg-[#34a874]/10"
                      : fieldErrors.agreementAccepted
                        ? "border-[#d94f56]/60 bg-[#d94f56]/10"
                        : "border-[#232732] bg-[#171a21] hover:border-[#343b4a]"
                  }`}
                >
                  <input
                    id={FIELD_DOM_IDS.agreementAccepted}
                    type="checkbox"
                    checked={form.agreementAccepted}
                    onChange={(e) => updateField("agreementAccepted", e.target.checked)}
                    disabled={submitting}
                    className="mt-0.5 h-5 w-5 shrink-0 rounded border-[#343b4a] bg-[#0a0b0e] accent-[#34a874] sm:h-4 sm:w-4"
                  />
                  <span className="text-sm leading-snug text-[#f3f4f6]">
                    I have read, understood, and voluntarily accept all six clauses of the Character
                    Kill (CK) Agreement, including the mandatory CK on leaving the faction.
                  </span>
                </label>
                {fieldErrors.agreementAccepted ? (
                  <p className="-mt-3 text-xs text-[#e6787d]">{fieldErrors.agreementAccepted}</p>
                ) : null}

                <div>
                  <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor={FIELD_DOM_IDS.signature}
                      className="text-xs font-medium text-[#f3f4f6]"
                    >
                      Electronic Signature (type your Character Name){" "}
                      <span className="text-[#e6787d]">*</span>
                    </label>
                    {signatureCheck.state === "match" ? (
                      <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[#59c191]">
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Matches Character Name</span>
                      </span>
                    ) : signatureCheck.state === "mismatch" ? (
                      <span className="font-mono text-[11px] text-[#e6787d]">
                        Must match &quot;{signatureCheck.expected}&quot;
                      </span>
                    ) : signatureCheck.state === "need_name" ? (
                      <span className="font-mono text-[11px] text-[#858e9e]">
                        Enter Character Name above first
                      </span>
                    ) : (
                      <span className="font-mono text-[11px] text-[#858e9e]">
                        Expected: {signatureCheck.expected}
                      </span>
                    )}
                  </div>
                  <input
                    id={FIELD_DOM_IDS.signature}
                    type="text"
                    autoComplete="off"
                    value={form.signature}
                    onChange={(e) => updateField("signature", e.target.value)}
                    disabled={submitting}
                    placeholder={signatureCheck.expected || "Exact Character Name"}
                    className={`dossier-input min-h-[44px] font-mono sm:min-h-0 ${
                      fieldErrors.signature || signatureCheck.state === "mismatch"
                        ? "dossier-input-error"
                        : signatureCheck.state === "match"
                          ? "border-[#34a874]/50"
                          : ""
                    }`}
                  />
                  {fieldErrors.signature ? (
                    <p className="mt-1.5 text-xs text-[#e6787d]">{fieldErrors.signature}</p>
                  ) : null}
                </div>
              </div>
            </div>
          </section>

          {submitError ? <InlineAlert variant="error">{submitError}</InlineAlert> : null}

          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#232732] bg-[#111318] px-5 py-4">
            <p className="text-xs text-[#858e9e]">
              Submitting locks your dossier for staff review. You can re-apply after a decision if
              needed.
            </p>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-[#343b4a] bg-[#f3f4f6] px-5 py-2.5 text-sm font-semibold text-[#0a0b0e] transition-colors hover:bg-[#e5e7eb] disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              <span>{submitting ? "Submitting Dossier…" : "Submit Application"}</span>
            </button>
          </div>
        </form>
      )}

      {pastApplications.length > 0 ? (
        <section className="space-y-4 border-t border-[#232732] pt-8">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-[#858e9e]" aria-hidden="true" />
            <h2 className="text-base font-semibold text-[#f3f4f6]">Past Applications</h2>
            <span className="rounded-full border border-[#232732] bg-[#171a21] px-2 py-0.5 font-mono text-[11px] text-[#9aa3b2]">
              {pastApplications.length}
            </span>
          </div>

          <div className="space-y-3">
            {pastApplications.map((app) => {
              const decisionDate = app.ck_at || app.reviewed_at || app.updated_at;
              const reason = app.ck_reason || app.rejection_reason;
              const expanded = Boolean(expandedPastIds[app.id]);
              return (
                <article key={app.id} className="dossier-card overflow-hidden">
                  <button
                    type="button"
                    aria-expanded={expanded}
                    onClick={() =>
                      setExpandedPastIds((prev) => ({ ...prev, [app.id]: !prev[app.id] }))
                    }
                    className="flex w-full flex-col gap-3 p-5 text-left transition-colors hover:bg-[#151821] sm:flex-row sm:items-start sm:justify-between"
                  >
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="text-sm font-semibold text-[#f3f4f6]">
                          {app.character_name || "Unnamed Character"}
                        </span>
                        <StatusBadge status={app.status} />
                        <span className="font-mono text-[11px] text-[#858e9e]">
                          #{shortId(app.id)}
                        </span>
                      </div>
                      {reason ? (
                        <p className="whitespace-pre-wrap break-words rounded-lg border border-[#232732] bg-[#171a21] px-3 py-2 text-xs leading-relaxed text-[#9aa3b2]">
                          <span className="font-medium text-[#f3f4f6]">
                            {app.ck_reason ? "CK Reason: " : "Reason: "}
                          </span>
                          {reason}
                        </p>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 items-center gap-3 font-mono text-[11px] text-[#858e9e] sm:text-right">
                      <div>
                        <div>
                          Submitted <TimestampText iso={app.submitted_at || app.created_at} />
                        </div>
                        {decisionDate && (app.ck_at || app.reviewed_at) ? (
                          <div className="mt-0.5">
                            Updated <TimestampText iso={decisionDate} />
                          </div>
                        ) : null}
                      </div>
                      {expanded ? (
                        <ChevronUp className="h-4 w-4 shrink-0" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
                      )}
                    </div>
                  </button>

                  {expanded ? (
                    <div className="space-y-3 border-t border-[#232732] bg-[#111318]/60 p-5 text-xs">
                      <div className="flex flex-wrap gap-3 font-mono text-[#9aa3b2]">
                        <span>IC Age: {app.character_age ?? "—"}</span>
                        <span>OOC Age: {app.ooc_age ?? "—"}</span>
                        <span>Agreement: {formatAgreementVersion(app.agreement_version)}</span>
                      </div>
                      {[
                        { label: "Previous Faction / Gang Experience", value: app.faction_experience },
                        { label: "Why they wanted to join", value: app.application_reason },
                        { label: "Recruiter / Referrer", value: app.recruiter },
                        { label: "Server Experience", value: app.server_experience },
                        { label: "Character Suitability", value: app.character_suitability },
                      ].map((row) => (
                        <div key={row.label} className="rounded-lg border border-[#232732] bg-[#171a21]/60 p-3">
                          <div className="font-mono text-[10px] uppercase tracking-wider text-[#858e9e]">
                            {row.label}
                          </div>
                          <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-relaxed text-[#f3f4f6]">
                            {row.value || "—"}
                          </p>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        </section>
      ) : null}
    </div>
  );
}

function ActiveApplicationTracker({
  application,
}: {
  application: ApplicantApplicationView;
}) {
  const steps = [
    { key: "submitted", label: "Submitted", state: "done" as const },
    { key: "review", label: "Under Review", state: "active" as const },
    { key: "decision", label: "Decision", state: "pending" as const },
  ];

  const qaRows = [
    { label: "Previous Faction / Gang Experience", value: application.faction_experience },
    { label: "Why do you want to join?", value: application.application_reason },
    { label: "Recruiter / Referrer", value: application.recruiter },
    { label: "Server Experience", value: application.server_experience },
    { label: "Character Suitability", value: application.character_suitability },
  ];

  return (
    <div className="space-y-6">
      <section className="dossier-card p-5 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#232732] pb-5">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <StatusBadge status={application.status} />
              <span className="font-mono text-xs text-[#858e9e]">
                #{shortId(application.id)}
              </span>
            </div>
            <h2 className="mt-2.5 text-xl font-semibold text-[#f3f4f6]">
              {application.character_name || "Submitted Dossier"}
            </h2>
            <p className="mt-1 text-sm text-[#9aa3b2]">
              Your dossier is queued for staff review. You will be notified on Discord once a
              decision is made.
            </p>
          </div>
          <div className="flex flex-wrap gap-3 font-mono text-xs">
            <div className="rounded-lg border border-[#232732] bg-[#171a21] px-3 py-2">
              <div className="text-[10px] uppercase tracking-wider text-[#858e9e]">IC Age</div>
              <div className="mt-0.5 text-[#f3f4f6]">{application.character_age ?? "—"}</div>
            </div>
            <div className="rounded-lg border border-[#232732] bg-[#171a21] px-3 py-2">
              <div className="text-[10px] uppercase tracking-wider text-[#858e9e]">OOC Age</div>
              <div className="mt-0.5 text-[#f3f4f6]">{application.ooc_age ?? "—"}</div>
            </div>
          </div>
        </div>

        {/* 3-Step Horizontal Progress */}
        <ol className="mt-6 grid gap-3 sm:grid-cols-3" aria-label="Review progress">
          {steps.map((step, index) => (
            <li
              key={step.key}
              className={`flex items-center gap-3 rounded-lg border px-4 py-3 ${
                step.state === "done"
                  ? "border-[#34a874]/30 bg-[#34a874]/10"
                  : step.state === "active"
                    ? "border-[#d99a2b]/40 bg-[#d99a2b]/10"
                    : "border-[#232732] bg-[#171a21]/60"
              }`}
            >
              <span
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border font-mono text-xs font-semibold ${
                  step.state === "done"
                    ? "border-[#34a874]/50 bg-[#34a874]/20 text-[#59c191]"
                    : step.state === "active"
                      ? "border-[#d99a2b]/60 bg-[#d99a2b]/20 text-[#e7b455]"
                      : "border-[#232732] bg-[#111318] text-[#858e9e]"
                }`}
              >
                {step.state === "done" ? (
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  index + 1
                )}
              </span>
              <div className="min-w-0">
                <div
                  className={`text-sm font-medium ${
                    step.state === "pending" ? "text-[#858e9e]" : "text-[#f3f4f6]"
                  }`}
                >
                  {step.label}
                </div>
                <div className="text-[11px] text-[#858e9e]">
                  {step.state === "done"
                    ? "Received"
                    : step.state === "active"
                      ? "In queue"
                      : "Pending"}
                </div>
              </div>
            </li>
          ))}
        </ol>

        <dl className="mt-6 grid gap-3 border-t border-[#232732] pt-5 text-xs sm:grid-cols-3">
          <div className="rounded-lg border border-[#232732] bg-[#171a21]/70 px-3.5 py-2.5">
            <dt className="font-mono text-[10px] uppercase tracking-wider text-[#858e9e]">
              Submitted
            </dt>
            <dd className="mt-1 font-mono text-[#f3f4f6]">
              <TimestampText iso={application.submitted_at || application.created_at} />
            </dd>
          </div>
          <div className="rounded-lg border border-[#232732] bg-[#171a21]/70 px-3.5 py-2.5">
            <dt className="font-mono text-[10px] uppercase tracking-wider text-[#858e9e]">
              CK Agreement
            </dt>
            <dd className="mt-1 font-mono text-[#59c191]">
              {application.agreement_accepted ? "Accepted" : "Pending"} ·{" "}
              {formatAgreementVersion(application.agreement_version)}
            </dd>
          </div>
          <div className="rounded-lg border border-[#232732] bg-[#171a21]/70 px-3.5 py-2.5">
            <dt className="font-mono text-[10px] uppercase tracking-wider text-[#858e9e]">
              Signed By
            </dt>
            <dd className="mt-1 truncate font-mono text-[#f3f4f6]">
              {application.signature || "—"}
            </dd>
          </div>
        </dl>
      </section>

      <section className="dossier-card p-5 sm:p-7">
        <div className="mb-5 border-b border-[#232732] pb-4">
          <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#858e9e]">
            Read-Only Summary
          </p>
          <h3 className="mt-1 text-base font-semibold text-[#f3f4f6]">Submitted Responses</h3>
        </div>
        <div className="space-y-4">
          {qaRows.map((row) => (
            <div key={row.label} className="rounded-lg border border-[#232732] bg-[#171a21]/70 p-4">
              <div className="text-xs font-medium uppercase tracking-wider text-[#858e9e]">
                {row.label}
              </div>
              <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-[#f3f4f6]">
                {row.value || "—"}
              </p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
