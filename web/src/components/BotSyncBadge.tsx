import { formatJobStatusLabel } from "@/lib/formatting";
import type { BotJobStatus } from "@/lib/types";

const JOB_STYLES: Record<BotJobStatus, string> = {
  PENDING: "border border-[#c4a35a]/60 px-2 py-0.5 text-[#d1b470]",
  PROCESSING: "border border-[#c4a35a]/60 px-2 py-0.5 text-[#d1b470]",
  COMPLETED: "text-[#a8b482]",
  FAILED: "border border-[#9e3535] px-2 py-0.5 text-[#d46a6a]",
};

export function BotSyncBadge({
  status,
  hasError = false,
  className = "",
}: {
  status: BotJobStatus | null | undefined;
  hasError?: boolean;
  className?: string;
}) {
  if (!status) {
    return (
      <span className={`inline-flex items-center text-[11px] font-medium uppercase tracking-wide text-[#8f8a7f] ${className}`}>
        No Sync
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-[2px] text-[11px] font-medium uppercase tracking-wide ${JOB_STYLES[status]} ${className}`}
    >
      <span>{formatJobStatusLabel(status)}</span>
      {hasError && status !== "FAILED" ? (
        <span className="text-[#d1b470]" title="Warning recorded on last sync">
          !
        </span>
      ) : null}
    </span>
  );
}
