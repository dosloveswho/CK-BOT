"use client";

import { useEffect, useId, useRef, useState } from "react";
import { AlertTriangle, Loader2, ShieldAlert, X } from "lucide-react";
import { APPLICATION_FIELD_LIMITS, normalizeInput } from "@/lib/validation";

interface ConfirmReasonModalProps {
  open: boolean;
  variant: "reject" | "ck";
  characterName: string | null;
  applicantUsername: string;
  submitting?: boolean;
  error?: string | null;
  onClose: () => void;
  onConfirm: (reason: string) => void | Promise<void>;
}

const MAX_REASON_LEN = APPLICATION_FIELD_LIMITS.reason.max;
const MIN_REASON_LEN = APPLICATION_FIELD_LIMITS.reason.min;

export function ConfirmReasonModal({
  open,
  variant,
  characterName,
  applicantUsername,
  submitting = false,
  error = null,
  onClose,
  onConfirm,
}: ConfirmReasonModalProps) {
  const [reason, setReason] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    if (!open) return;
    setReason("");
    setLocalError(null);
    const frame = requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !submitting) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      cancelAnimationFrame(frame);
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose, submitting]);

  if (!open) return null;

  const isCk = variant === "ck";
  const cleanedLength = normalizeInput(reason, { allowNewlines: true }).length;
  const displayName = characterName?.trim() || applicantUsername;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const cleaned = normalizeInput(reason, { allowNewlines: true });
    if (cleaned.length < MIN_REASON_LEN) {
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#040507]/80 p-4 backdrop-blur-sm"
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
      <div className="w-full max-w-lg rounded-xl border border-[#232732] bg-[#111318] shadow-2xl">
        <div
          className={`flex items-start justify-between gap-4 border-b px-5 py-4 ${
            isCk ? "border-[#b43b40]/35 bg-[#b43b40]/10" : "border-[#232732]"
          }`}
        >
          <div className="flex items-start gap-3">
            <div
              className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${
                isCk
                  ? "border-[#b43b40]/45 bg-[#b43b40]/20 text-[#df7b7f]"
                  : "border-[#d94f56]/35 bg-[#d94f56]/12 text-[#e6787d]"
              }`}
            >
              {isCk ? (
                <ShieldAlert className="h-4.5 w-4.5" aria-hidden="true" />
              ) : (
                <AlertTriangle className="h-4.5 w-4.5" aria-hidden="true" />
              )}
            </div>
            <div>
              <h2 id={titleId} className="text-base font-semibold text-[#f3f4f6]">
                {isCk ? "Confirm Character Kill (CK)" : "Reject Application"}
              </h2>
              <p id={descId} className="mt-1 text-xs leading-relaxed text-[#9aa3b2]">
                {isCk
                  ? `Record a permanent CK for ${displayName} (@${applicantUsername}). This removes faction access via the bot sync queue and notifies the member.`
                  : `Reject the application submitted by ${displayName} (@${applicantUsername}). This reason is logged and shared with the applicant.`}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="rounded-lg p-1.5 text-[#697282] transition-colors hover:bg-[#171a21] hover:text-[#f3f4f6] disabled:opacity-50"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label
                htmlFor="confirm-reason-input"
                className="text-xs font-medium uppercase tracking-wider text-[#9aa3b2]"
              >
                {isCk ? "CK Reason" : "Rejection Reason"}
              </label>
              <span
                className={`font-mono text-xs ${
                  cleanedLength > MAX_REASON_LEN ? "text-[#d94f56]" : "text-[#697282]"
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
              placeholder={
                isCk
                  ? "Explain why this character is being CK'd (visible in audit log and applicant notice)..."
                  : "Provide a clear, constructive reason for rejection..."
              }
              className={`dossier-input resize-y ${
                localError || error ? "dossier-input-error" : ""
              }`}
            />
          </div>

          {(localError || error) && (
            <div
              role="alert"
              className="rounded-lg border border-[#d94f56]/35 bg-[#d94f56]/10 px-3 py-2 text-xs text-[#e6787d]"
            >
              {localError || error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 border-t border-[#232732] pt-4">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="rounded-lg border border-[#232732] bg-[#171a21] px-3.5 py-2 text-sm font-medium text-[#9aa3b2] transition-colors hover:border-[#343b4a] hover:text-[#f3f4f6] disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || cleanedLength < MIN_REASON_LEN || cleanedLength > MAX_REASON_LEN}
              className={`inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-sm font-medium text-[#f3f4f6] transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                isCk
                  ? "border-[#b43b40] bg-[#b43b40] hover:bg-[#c5444a]"
                  : "border-[#d94f56] bg-[#d94f56] hover:bg-[#e15c63]"
              }`}
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              <span>{isCk ? "Confirm CK" : "Confirm Rejection"}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
