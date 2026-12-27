"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Loader2, X } from "lucide-react";
import { APPLICATION_FIELD_LIMITS, normalizeInput } from "@/lib/validation";

interface ConfirmReasonModalProps {
  open: boolean;
  variant: "reject" | "ck";
  characterName: string | null;
  applicantUsername: string;
  submitting?: boolean;
  error?: string | null;
  title?: string;
  description?: string;
  reasonLabel?: string;
  reasonPlaceholder?: string;
  confirmLabel?: string;
  allowEmpty?: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => void | Promise<void>;
}

const MAX_REASON_LEN = APPLICATION_FIELD_LIMITS.reason.max;
const MIN_REASON_LEN = APPLICATION_FIELD_LIMITS.reason.min;

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function ConfirmReasonModal({
  open,
  variant,
  characterName,
  applicantUsername,
  submitting = false,
  error = null,
  title,
  description,
  reasonLabel,
  reasonPlaceholder,
  confirmLabel,
  allowEmpty = false,
  onClose,
  onConfirm,
}: ConfirmReasonModalProps) {
  const [reason, setReason] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    if (!open) return;
    restoreFocusRef.current = document.activeElement as HTMLElement | null;
    setReason("");
    setLocalError(null);

    const frame = requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !submitting) {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key === "Tab" && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        ).filter((el) => el.offsetParent !== null);
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (event.shiftKey) {
          if (document.activeElement === first || !dialogRef.current.contains(document.activeElement)) {
            event.preventDefault();
            last.focus();
          }
        } else if (document.activeElement === last || !dialogRef.current.contains(document.activeElement)) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      cancelAnimationFrame(frame);
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
      const prev = restoreFocusRef.current;
      if (prev && typeof prev.focus === "function") {
        prev.focus();
      }
    };
  }, [open, onClose, submitting]);

  if (!open) return null;

  const isCk = variant === "ck";
  const cleanedLength = normalizeInput(reason, { allowNewlines: true }).length;
  const displayName = characterName?.trim() || applicantUsername;

  const resolvedTitle = title ?? (isCk ? "Confirm Character Kill (CK)" : "Reject Application");
  const resolvedDescription =
    description ??
    (isCk
      ? `Record a permanent CK for ${displayName} (@${applicantUsername}). This removes faction access via Discord sync and notifies the member.`
      : `Reject the application submitted by ${displayName} (@${applicantUsername}). This reason is logged and shared with the applicant.`);
  const resolvedReasonLabel = reasonLabel ?? (isCk ? "CK Reason" : "Rejection Reason");
  const resolvedPlaceholder =
    reasonPlaceholder ??
    (isCk
      ? "Explain why this character is being CK'd..."
      : "Provide a clear reason for rejection...");
  const resolvedConfirmLabel = confirmLabel ?? (isCk ? "Confirm CK" : "Confirm Rejection");

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const cleaned = normalizeInput(reason, { allowNewlines: true });
    if (!allowEmpty && cleaned.length < MIN_REASON_LEN) {
      setLocalError("Please enter a reason before confirming.");
      return;
    }
    if (cleaned.length > MAX_REASON_LEN) {
      setLocalError(`Reason must be at most ${MAX_REASON_LEN} characters.`);
      return;
    }
    setLocalError(null);
    await onConfirm(cleaned);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#0b0b0a]/80 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descId}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !submitting) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        className="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-none border border-[#2c2b28] border-t-2 border-t-[#9e3535] bg-[#181816] pb-[env(safe-area-inset-bottom)] sm:rounded-[2px] sm:pb-0"
      >
        <div className="flex items-start justify-between gap-4 border-b border-[#2c2b28] px-5 py-4">
          <div>
            <h2
              id={titleId}
              className="font-display text-2xl font-bold uppercase tracking-tight text-[#ece8df]"
            >
              {resolvedTitle}
            </h2>
            <p id={descId} className="mt-1 text-xs leading-relaxed text-[#b4afa3]">
              {resolvedDescription}
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[2px] text-[#8f8a7f] transition-colors hover:bg-[#1e1e1b] hover:text-[#ece8df] disabled:opacity-50 sm:h-8 sm:w-8"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 overflow-y-auto p-5">
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label
                htmlFor="confirm-reason-input"
                className="text-xs font-medium text-[#b4afa3]"
              >
                {resolvedReasonLabel}
              </label>
              <span
                className={`font-mono text-xs tabular-nums ${
                  cleanedLength > MAX_REASON_LEN ? "text-[#d46a6a]" : "text-[#8f8a7f]"
                }`}
              >
                {cleanedLength} / {MAX_REASON_LEN}
              </span>
            </div>
            <textarea
              ref={textareaRef}
              id="confirm-reason-input"
              rows={4}
              maxLength={MAX_REASON_LEN + 50}
              value={reason}
              onChange={(event) => {
                setReason(event.target.value);
                if (localError) setLocalError(null);
              }}
              disabled={submitting}
              placeholder={resolvedPlaceholder}
              className={`dossier-input resize-y ${
                localError || error ? "dossier-input-error" : ""
              }`}
            />
          </div>

          {(localError || error) && (
            <div
              role="alert"
              className="border-l-2 border-[#9e3535] bg-[#141412] px-3 py-2 text-xs text-[#d46a6a]"
            >
              {localError || error}
            </div>
          )}

          <div className="flex flex-col-reverse gap-2.5 border-t border-[#2c2b28] pt-4 sm:flex-row sm:items-center sm:justify-end">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="inline-flex min-h-[44px] items-center justify-center rounded-[2px] border border-[#2c2b28] px-4 text-sm font-medium text-[#b4afa3] transition-colors hover:border-[#45433e] hover:text-[#ece8df] disabled:opacity-50 sm:min-h-[38px]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={
                submitting ||
                (!allowEmpty && cleanedLength < MIN_REASON_LEN) ||
                cleanedLength > MAX_REASON_LEN
              }
              className="dossier-btn-danger min-h-[44px] px-4 text-sm sm:min-h-[38px]"
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              <span>{resolvedConfirmLabel}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
