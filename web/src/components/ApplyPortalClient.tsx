"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Loader2,
  RefreshCw,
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
          ? "text-[#d46a6a]"
          : len > 0 && !meetsMin
            ? "text-[#d1b470]"
            : meetsMin
              ? "text-[#a8b482]"
              : "text-[#8f8a7f]"
      }`}
    >
      {len}/{max}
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
        setLoadError("Network error while loading your application. Please try again.");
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
      setSubmitError("Fix the highlighted fields before submitting.");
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
        showToast("You already have a pending application.", "info");
        await fetchPortalState({ silent: true, hydrateDraft: false });
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }

      if (!res.ok) {
        const payload = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        if (res.status === 403 && payload?.code === "NOT_GUILD_MEMBER") {
          setIsGuildMember(false);
        }
        const msg = payload?.error || "Submission failed. Check your answers and try again.";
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
      showToast("Application submitted. Staff have been notified.", "success");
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
      <section className="mx-auto max-w-md border-t border-b border-[#2c2b28] py-12 text-center">
        <h1 className="font-display text-3xl font-bold tracking-tight text-[#ece8df]">
          Sign in to apply
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-[#b4afa3]">
          Sign in with Discord to fill out your {factionName} application, keep drafts synced, and
          check your review status.
        </p>
        <div className="mt-7">
          <a
            href="/api/auth/login?next=/apply"
            className="dossier-btn-primary inline-flex min-h-[44px] items-center justify-center gap-2.5 px-6 py-2.5 text-sm font-semibold"
          >
            <DiscordMark className="h-4 w-4" />
            <span>Sign in with Discord</span>
          </a>
        </div>
        <p className="mt-4 text-xs text-[#8f8a7f]">
          Reads your Discord identity and server membership only.
        </p>
      </section>
    );
  }

  if (loading) {
    return <SkeletonList rows={6} />;
  }

  if (loadError) {
    return (
      <section className="mx-auto max-w-md border-t border-b border-[#2c2b28] py-12 text-center">
        <h1 className="font-display text-2xl font-bold text-[#ece8df]">Could not load page</h1>
        <p className="mt-2 text-sm text-[#b4afa3]">{loadError}</p>
        <button
          type="button"
          onClick={() => void fetchPortalState({ hydrateDraft: true })}
          className="dossier-btn-primary mt-6 inline-flex min-h-[44px] items-center gap-2 px-5 py-2 text-sm font-semibold"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          <span>Retry</span>
        </button>
      </section>
    );
  }

  return (
    <div className="space-y-8">
      <header className="flex flex-col gap-3 border-b border-[#2c2b28] pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight text-[#ece8df] sm:text-4xl">
            {activeApplication ? "Application Status" : "Apply"}
          </h1>
          <p className="mt-1 text-xs text-[#8f8a7f]">
            CK Agreement{" "}
            <span className="font-mono text-[#b4afa3]">
              {formatAgreementVersion(agreementVersion)}
            </span>
          </p>
        </div>
        <button
          type="button"
          onClick={() => void fetchPortalState({ silent: true, hydrateDraft: false, notify: true })}
          disabled={refreshing}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[2px] border border-[#2c2b28] bg-[#181816] px-3.5 py-2 text-xs font-medium text-[#b4afa3] transition-colors hover:border-[#45433e] hover:text-[#ece8df] disabled:opacity-50 sm:min-h-[36px]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} aria-hidden="true" />
          <span>Refresh</span>
        </button>
      </header>

      {!isGuildMember ? (
        <section className="space-y-4 border-l-2 border-[#c4a35a] pl-5 py-1">
          <h2 className="font-display text-2xl font-bold text-[#ece8df]">
            Join the Discord server first
          </h2>
          <p className="max-w-xl text-sm leading-relaxed text-[#b4afa3]">
            Your Discord account (<span className="font-mono text-[#ece8df]">@{user.username}</span>)
            is not in the {factionName} server right now. Join the server, then refresh your status.
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            {inviteUrl ? (
              <a
                href={inviteUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="dossier-btn-primary inline-flex min-h-[44px] items-center gap-2 px-5 py-2 text-sm font-semibold sm:min-h-[38px]"
              >
                <span>Join Discord</span>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            ) : null}
            <button
              type="button"
              onClick={() => void fetchPortalState({ silent: true, hydrateDraft: true })}
              disabled={refreshing}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-[2px] border border-[#2c2b28] bg-[#181816] px-4 py-2 text-sm font-medium text-[#ece8df] hover:border-[#45433e] disabled:opacity-50 sm:min-h-[38px]"
            >
              <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} aria-hidden="true" />
              <span>Refresh Status</span>
            </button>
          </div>
        </section>
      ) : activeApplication ? (
        <ActiveApplicationTracker application={activeApplication} />
      ) : blockedReason ? (
        <section className="border-l-2 border-[#9e3535] pl-5 py-1">
          <h2 className="font-display text-2xl font-bold text-[#ece8df]">Unable to apply</h2>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-[#b4afa3]">
            Your account is blocked from applying: {blockedReason}
          </p>
        </section>
      ) : !recruitmentOpen ? (
        <section className="border-l-2 border-[#c4a35a] pl-5 py-1">
          <h2 className="font-display text-2xl font-bold text-[#ece8df]">
            Recruitment is closed
          </h2>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-[#b4afa3]">
            {recruitmentClosedMessage ||
              "Applications are paused right now. Check back later."}
          </p>
        </section>
      ) : cooldownUntil ? (
        <section className="border-l-2 border-[#c4a35a] pl-5 py-1">
          <h2 className="font-display text-2xl font-bold text-[#ece8df]">
            Cooldown active
          </h2>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-[#b4afa3]">
            You can submit a new application{" "}
            <TimestampText iso={cooldownUntil} mode="relative" /> (
            <TimestampText iso={cooldownUntil} mode="datetime" />).
          </p>
        </section>
      ) : (
        <form onSubmit={handleSubmit} noValidate className="space-y-10">
          {/* Flat Underline Step Bar + Draft Controls */}
          <div className="sticky top-16 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-[#2c2b28] bg-[#111110]/95 py-2.5 backdrop-blur-md">
            <nav aria-label="Form sections" className="flex items-center gap-5 text-xs font-medium">
              {(
                [
                  { href: "#sec-identity", label: "Identity", done: sectionProgress.sec1Done },
                  { href: "#sec-questionnaire", label: "Questions", done: sectionProgress.sec2Done },
                  { href: "#sec-agreement", label: "CK Agreement", done: sectionProgress.sec3Done },
                ] as const
              ).map((step) => (
                <a
                  key={step.href}
                  href={step.href}
                  className={`border-b-2 pb-1 transition-colors ${
                    step.done
                      ? "border-[#8d9968] text-[#a8b482]"
                      : "border-transparent text-[#8f8a7f] hover:text-[#ece8df]"
                  }`}
                >
                  {step.label}
                </a>
              ))}
            </nav>

            <div className="flex flex-wrap items-center gap-4 text-xs">
              <span className="text-[#8f8a7f]">
                {draftState === "saving" ? (
                  "Saving draft…"
                ) : draftState === "saved" ? (
                  <>
                    Draft saved
                    {draftSavedAt ? (
                      <span className="hidden sm:inline">
                        {" "}
                        · <TimestampText iso={draftSavedAt} mode="relative" className="font-mono" />
                      </span>
                    ) : null}
                  </>
                ) : draftState === "error" ? (
                  <span className="text-[#d1b470]">Saved locally</span>
                ) : (
                  <span className="hidden sm:inline">Auto-saves as you type</span>
                )}
              </span>

              {confirmClearDraft ? (
                <span className="inline-flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleClearDraft()}
                    disabled={clearingDraft}
                    className="font-semibold text-[#d46a6a] hover:underline disabled:opacity-50"
                  >
                    {clearingDraft ? "Clearing…" : "Confirm clear"}
                  </button>
                  <button
                    type="button"
                    disabled={clearingDraft}
                    onClick={() => setConfirmClearDraft(false)}
                    className="text-[#8f8a7f] hover:text-[#ece8df]"
                  >
                    Cancel
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClearDraft(true)}
                  disabled={clearingDraft || submitting}
                  className="min-h-[36px] text-[#8f8a7f] underline-offset-4 transition-colors hover:text-[#d46a6a] hover:underline disabled:opacity-50 sm:min-h-0"
                >
                  Clear draft
                </button>
              )}
            </div>
          </div>

          {/* Section 1: Identity */}
          <section id="sec-identity" className="scroll-mt-32 space-y-5">
            <h2 className="font-display text-2xl font-bold text-[#ece8df]">Character &amp; Age</h2>

            <div className="grid gap-5 sm:grid-cols-4">
              <div className="sm:col-span-2">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label
                    htmlFor={FIELD_DOM_IDS.characterName}
                    className="text-xs font-medium text-[#ece8df]"
                  >
                    Character Name <span className="text-[#d46a6a]">*</span>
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
                  className={`dossier-input min-h-[44px] sm:min-h-0 ${fieldErrors.characterName ? "border-[#d46a6a]" : ""}`}
                />
                {fieldErrors.characterName ? (
                  <p className="mt-1.5 text-xs text-[#d46a6a]">{fieldErrors.characterName}</p>
                ) : null}
              </div>

              <div>
                <label
                  htmlFor={FIELD_DOM_IDS.characterAge}
                  className="mb-1.5 block text-xs font-medium text-[#ece8df]"
                >
                  IC Age <span className="text-[#d46a6a]">*</span>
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
                  className={`dossier-input min-h-[44px] font-mono sm:min-h-0 ${fieldErrors.characterAge ? "border-[#d46a6a]" : ""}`}
                />
                {fieldErrors.characterAge ? (
                  <p className="mt-1.5 text-xs text-[#d46a6a]">{fieldErrors.characterAge}</p>
                ) : (
                  <p className="mt-1.5 font-mono text-[11px] text-[#8f8a7f]">18–99</p>
                )}
              </div>

              <div>
                <label
                  htmlFor={FIELD_DOM_IDS.oocAge}
                  className="mb-1.5 block text-xs font-medium text-[#ece8df]"
                >
                  OOC Age <span className="text-[#d46a6a]">*</span>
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
                  className={`dossier-input min-h-[44px] font-mono sm:min-h-0 ${fieldErrors.oocAge ? "border-[#d46a6a]" : ""}`}
                />
                {fieldErrors.oocAge ? (
                  <p className="mt-1.5 text-xs text-[#d46a6a]">{fieldErrors.oocAge}</p>
                ) : (
                  <p className="mt-1.5 font-mono text-[11px] text-[#8f8a7f]">16–99</p>
                )}
              </div>
            </div>
          </section>

          {/* Section 2: Questions */}
          <section
            id="sec-questionnaire"
            className="scroll-mt-32 space-y-5 border-t border-[#2c2b28] pt-8"
          >
            <h2 className="font-display text-2xl font-bold text-[#ece8df]">
              Experience &amp; Suitability
            </h2>

            <div className="space-y-5">
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label
                    htmlFor={FIELD_DOM_IDS.factionExperience}
                    className="text-xs font-medium text-[#ece8df]"
                  >
                    Previous Faction / Gang Experience <span className="text-[#d46a6a]">*</span>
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
                  placeholder="List past factions or gangs and roles held, or write 'None'."
                  className={`dossier-input resize-y ${fieldErrors.factionExperience ? "border-[#d46a6a]" : ""}`}
                />
                {fieldErrors.factionExperience ? (
                  <p className="mt-1.5 text-xs text-[#d46a6a]">{fieldErrors.factionExperience}</p>
                ) : null}
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label
                    htmlFor={FIELD_DOM_IDS.applicationReason}
                    className="text-xs font-medium text-[#ece8df]"
                  >
                    Why do you want to join? <span className="text-[#d46a6a]">*</span>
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
                  placeholder="Explain your motivation and what kind of RP you want to build here."
                  className={`dossier-input resize-y ${fieldErrors.applicationReason ? "border-[#d46a6a]" : ""}`}
                />
                {fieldErrors.applicationReason ? (
                  <p className="mt-1.5 text-xs text-[#d46a6a]">{fieldErrors.applicationReason}</p>
                ) : null}
              </div>

              <div className="grid gap-5 sm:grid-cols-2">
                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <label
                      htmlFor={FIELD_DOM_IDS.recruiter}
                      className="text-xs font-medium text-[#ece8df]"
                    >
                      Recruiter / Referrer <span className="text-[#d46a6a]">*</span>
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
                    className={`dossier-input min-h-[44px] sm:min-h-0 ${fieldErrors.recruiter ? "border-[#d46a6a]" : ""}`}
                  />
                  {fieldErrors.recruiter ? (
                    <p className="mt-1.5 text-xs text-[#d46a6a]">{fieldErrors.recruiter}</p>
                  ) : null}
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <label
                      htmlFor={FIELD_DOM_IDS.serverExperience}
                      className="text-xs font-medium text-[#ece8df]"
                    >
                      Server Experience <span className="text-[#d46a6a]">*</span>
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
                    className={`dossier-input min-h-[44px] sm:min-h-0 ${fieldErrors.serverExperience ? "border-[#d46a6a]" : ""}`}
                  />
                  {fieldErrors.serverExperience ? (
                    <p className="mt-1.5 text-xs text-[#d46a6a]">{fieldErrors.serverExperience}</p>
                  ) : null}
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label
                    htmlFor={FIELD_DOM_IDS.characterSuitability}
                    className="text-xs font-medium text-[#ece8df]"
                  >
                    Character Suitability <span className="text-[#d46a6a]">*</span>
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
                  placeholder="Describe your character's background, strengths, flaws, and fit."
                  className={`dossier-input resize-y ${fieldErrors.characterSuitability ? "border-[#d46a6a]" : ""}`}
                />
                {fieldErrors.characterSuitability ? (
                  <p className="mt-1.5 text-xs text-[#d46a6a]">{fieldErrors.characterSuitability}</p>
                ) : null}
              </div>
            </div>
          </section>

          {/* Section 3: Flat Legal CK Agreement */}
          <section
            id="sec-agreement"
            className="scroll-mt-32 space-y-6 border-t border-[#2c2b28] pt-8"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-display text-2xl font-bold text-[#ece8df]">
                {CK_AGREEMENT_TITLE}
              </h2>
              <span className="font-mono text-xs text-[#8f8a7f]">
                {formatAgreementVersion(agreementVersion)}
              </span>
            </div>

            <div className="max-w-3xl space-y-2 text-sm leading-relaxed text-[#b4afa3]">
              <p>{CK_AGREEMENT_INTRO}</p>
              <p className="font-medium text-[#ece8df]">{CK_AGREEMENT_LEAD_IN}</p>
            </div>

            <ol className="divide-y divide-[#2c2b28] border-t border-b border-[#2c2b28]">
              {CK_AGREEMENT_CLAUSES.map((clause) => {
                const isMandatory = Boolean(clause.highlighted || clause.mandatory);
                return (
                  <li
                    key={clause.number}
                    className={`py-4 ${
                      isMandatory ? "border-l-2 border-l-[#9e3535] pl-4" : ""
                    }`}
                  >
                    <div className="flex items-baseline gap-3">
                      <span
                        className={`shrink-0 font-mono text-xs ${
                          isMandatory ? "text-[#d46a6a]" : "text-[#8f8a7f]"
                        }`}
                      >
                        {clause.number}.
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-baseline gap-2">
                          <h3 className="text-sm font-semibold text-[#ece8df]">{clause.title}</h3>
                          {isMandatory ? (
                            <span className="text-[11px] font-medium uppercase tracking-wide text-[#d46a6a]">
                              Mandatory
                            </span>
                          ) : null}
                        </div>
                        <p
                          className={`mt-1 text-sm leading-relaxed ${
                            isMandatory ? "text-[#ece8df]" : "text-[#b4afa3]"
                          }`}
                        >
                          {clause.body}
                        </p>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>

            <div className="space-y-5">
              <p className="text-xs leading-relaxed text-[#b4afa3]">
                {CK_AGREEMENT_ACKNOWLEDGMENT}
              </p>

              <label
                htmlFor={FIELD_DOM_IDS.agreementAccepted}
                className={`flex cursor-pointer items-start gap-3 border-l-2 py-2 pl-4 transition-colors ${
                  form.agreementAccepted
                    ? "border-[#8d9968]"
                    : fieldErrors.agreementAccepted
                      ? "border-[#9e3535]"
                      : "border-[#2c2b28] hover:border-[#45433e]"
                }`}
              >
                <input
                  id={FIELD_DOM_IDS.agreementAccepted}
                  type="checkbox"
                  checked={form.agreementAccepted}
                  onChange={(e) => updateField("agreementAccepted", e.target.checked)}
                  disabled={submitting}
                  className="mt-0.5 h-5 w-5 shrink-0 accent-[#8d9968] sm:h-4 sm:w-4"
                />
                <span className="text-sm leading-snug text-[#ece8df]">
                  I have read, understood, and voluntarily accept all six clauses of the Character
                  Kill (CK) Agreement, including the mandatory CK on leaving the faction.
                </span>
              </label>
              {fieldErrors.agreementAccepted ? (
                <p className="-mt-3 text-xs text-[#d46a6a]">{fieldErrors.agreementAccepted}</p>
              ) : null}

              <div className="max-w-md">
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor={FIELD_DOM_IDS.signature}
                    className="text-xs font-medium text-[#ece8df]"
                  >
                    Signature (type your Character Name) <span className="text-[#d46a6a]">*</span>
                  </label>
                  {signatureCheck.state === "match" ? (
                    <span className="text-xs text-[#a8b482]">Matches</span>
                  ) : signatureCheck.state === "mismatch" ? (
                    <span className="text-xs text-[#d46a6a]">
                      Must match &quot;{signatureCheck.expected}&quot;
                    </span>
                  ) : signatureCheck.state === "need_name" ? (
                    <span className="text-xs text-[#8f8a7f]">Enter Character Name first</span>
                  ) : (
                    <span className="font-mono text-[11px] text-[#8f8a7f]">
                      {signatureCheck.expected}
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
                      ? "border-[#d46a6a]"
                      : signatureCheck.state === "match"
                        ? "border-[#8d9968]"
                        : ""
                  }`}
                />
                {fieldErrors.signature ? (
                  <p className="mt-1.5 text-xs text-[#d46a6a]">{fieldErrors.signature}</p>
                ) : null}
              </div>
            </div>
          </section>

          {submitError ? <InlineAlert variant="error">{submitError}</InlineAlert> : null}

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[#2c2b28] pt-6">
            <p className="text-xs text-[#8f8a7f]">
              Submitting locks this application for staff review. You can reapply after a decision.
            </p>
            <button
              type="submit"
              disabled={submitting}
              className="dossier-btn-primary inline-flex min-h-[44px] w-full items-center justify-center gap-2 px-6 py-2.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              <span>{submitting ? "Submitting…" : "Submit Application"}</span>
            </button>
          </div>
        </form>
      )}

      {pastApplications.length > 0 ? (
        <section className="space-y-4 border-t border-[#2c2b28] pt-8">
          <div className="flex items-baseline gap-2.5">
            <h2 className="font-display text-2xl font-bold text-[#ece8df]">Past Applications</h2>
            <span className="font-mono text-xs text-[#8f8a7f]">{pastApplications.length}</span>
          </div>

          <div className="divide-y divide-[#2c2b28] border-t border-b border-[#2c2b28]">
            {pastApplications.map((app) => {
              const decisionDate = app.ck_at || app.reviewed_at || app.updated_at;
              const reason = app.ck_reason || app.rejection_reason;
              const expanded = Boolean(expandedPastIds[app.id]);
              return (
                <article key={app.id}>
                  <button
                    type="button"
                    aria-expanded={expanded}
                    onClick={() =>
                      setExpandedPastIds((prev) => ({ ...prev, [app.id]: !prev[app.id] }))
                    }
                    className="flex w-full flex-col gap-2 py-4 text-left transition-colors hover:bg-[#181816]/60 sm:flex-row sm:items-start sm:justify-between sm:px-2"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="text-sm font-semibold text-[#ece8df]">
                          {app.character_name || "Unnamed Character"}
                        </span>
                        <StatusBadge status={app.status} />
                        <span className="font-mono text-[11px] text-[#8f8a7f]">
                          #{shortId(app.id)}
                        </span>
                      </div>
                      {reason ? (
                        <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-[#b4afa3]">
                          <span className="font-medium text-[#ece8df]">
                            {app.ck_reason ? "CK reason: " : "Reason: "}
                          </span>
                          {reason}
                        </p>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 items-center gap-3 font-mono text-[11px] text-[#8f8a7f] sm:text-right">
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
                    <dl className="divide-y divide-[#2c2b28]/70 border-t border-[#2c2b28] bg-[#181816]/50 px-3 py-2 text-xs">
                      <div className="flex flex-wrap gap-x-6 gap-y-1 py-2.5 font-mono text-[#b4afa3]">
                        <span>IC {app.character_age ?? "—"}</span>
                        <span>OOC {app.ooc_age ?? "—"}</span>
                        <span>Agreement {formatAgreementVersion(app.agreement_version)}</span>
                      </div>
                      {[
                        { label: "Previous Faction / Gang Experience", value: app.faction_experience },
                        { label: "Why they wanted to join", value: app.application_reason },
                        { label: "Recruiter / Referrer", value: app.recruiter },
                        { label: "Server Experience", value: app.server_experience },
                        { label: "Character Suitability", value: app.character_suitability },
                      ].map((row) => (
                        <div key={row.label} className="py-2.5">
                          <dt className="text-[11px] font-medium text-[#8f8a7f]">{row.label}</dt>
                          <dd className="mt-1 whitespace-pre-wrap break-words text-xs leading-relaxed text-[#ece8df]">
                            {row.value || "—"}
                          </dd>
                        </div>
                      ))}
                    </dl>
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
    { key: "submitted", label: "Submitted", detail: "Received", state: "done" as const },
    { key: "review", label: "Under Review", detail: "In queue", state: "active" as const },
    { key: "decision", label: "Decision", detail: "Pending", state: "pending" as const },
  ];

  const qaRows = [
    { label: "Previous Faction / Gang Experience", value: application.faction_experience },
    { label: "Why do you want to join?", value: application.application_reason },
    { label: "Recruiter / Referrer", value: application.recruiter },
    { label: "Server Experience", value: application.server_experience },
    { label: "Character Suitability", value: application.character_suitability },
  ];

  return (
    <div className="space-y-8">
      <section className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <StatusBadge status={application.status} />
              <span className="font-mono text-xs text-[#8f8a7f]">
                #{shortId(application.id)}
              </span>
            </div>
            <h2 className="mt-2 font-display text-3xl font-bold text-[#ece8df]">
              {application.character_name || "Submitted Application"}
            </h2>
            <p className="mt-1 text-sm text-[#b4afa3]">
              Your application is waiting for staff review. You will get a Discord DM once a
              decision is made.
            </p>
          </div>
          <div className="flex gap-6 font-mono text-xs">
            <div>
              <div className="text-[11px] text-[#8f8a7f]">IC Age</div>
              <div className="mt-0.5 text-base font-medium text-[#ece8df]">
                {application.character_age ?? "—"}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[#8f8a7f]">OOC Age</div>
              <div className="mt-0.5 text-base font-medium text-[#ece8df]">
                {application.ooc_age ?? "—"}
              </div>
            </div>
          </div>
        </div>

        <ol
          className="grid gap-4 border-t border-b border-[#2c2b28] py-4 sm:grid-cols-3"
          aria-label="Review progress"
        >
          {steps.map((step, index) => (
            <li
              key={step.key}
              className={`border-l-2 pl-3 ${
                step.state === "done"
                  ? "border-[#8d9968]"
                  : step.state === "active"
                    ? "border-[#c4a35a]"
                    : "border-[#2c2b28]"
              }`}
            >
              <div
                className={`text-sm font-medium ${
                  step.state === "pending" ? "text-[#8f8a7f]" : "text-[#ece8df]"
                }`}
              >
                {index + 1}. {step.label}
              </div>
              <div className="text-xs text-[#8f8a7f]">{step.detail}</div>
            </li>
          ))}
        </ol>

        <dl className="grid gap-4 text-xs sm:grid-cols-3">
          <div>
            <dt className="text-[#8f8a7f]">Submitted</dt>
            <dd className="mt-1 font-mono text-[#ece8df]">
              <TimestampText iso={application.submitted_at || application.created_at} />
            </dd>
          </div>
          <div>
            <dt className="text-[#8f8a7f]">CK Agreement</dt>
            <dd className="mt-1 font-mono text-[#a8b482]">
              {application.agreement_accepted ? "Accepted" : "Pending"} ·{" "}
              {formatAgreementVersion(application.agreement_version)}
            </dd>
          </div>
          <div>
            <dt className="text-[#8f8a7f]">Signed By</dt>
            <dd className="mt-1 truncate font-mono text-[#ece8df]">
              {application.signature || "—"}
            </dd>
          </div>
        </dl>
      </section>

      <section className="border-t border-[#2c2b28] pt-6">
        <h3 className="font-display text-xl font-bold text-[#ece8df]">Submitted Answers</h3>
        <dl className="mt-4 divide-y divide-[#2c2b28] border-t border-b border-[#2c2b28]">
          {qaRows.map((row) => (
            <div key={row.label} className="py-4">
              <dt className="text-xs font-medium text-[#8f8a7f]">{row.label}</dt>
              <dd className="mt-1.5 whitespace-pre-wrap break-words text-sm leading-relaxed text-[#ece8df]">
                {row.value || "—"}
              </dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
