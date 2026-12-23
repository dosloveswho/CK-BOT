import { formatJobStatusLabel } from "@/lib/formatting";
import type { BotJobStatus } from "@/lib/types";

const JOB_STYLES: Record<
  BotJobStatus,
  { dot: string; pill: string; pulse?: boolean }
> = {
  PENDING: {
    dot: "bg-[#d99a2b]",
    pill: "border-[#d99a2b]/25 bg-[#d99a2b]/10 text-[#e7b455]",
    pulse: true,
  },
  PROCESSING: {
    dot: "bg-[#d99a2b]",
    pill: "border-[#d99a2b]/40 bg-[#d99a2b]/15 text-[#ecc16b]",
    pulse: true,
  },
  COMPLETED: {
    dot: "bg-[#34a874]",
    pill: "border-[#34a874]/25 bg-[#34a874]/10 text-[#59c191]",
  },
  FAILED: {
    dot: "bg-[#d94f56]",
    pill: "border-[#d94f56]/35 bg-[#d94f56]/12 text-[#e6787d]",
  },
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
      <span
        className={`inline-flex items-center gap-1.5 rounded-full border border-[#232732] bg-[#171a21] px-2.5 py-0.5 text-xs font-medium text-[#697282] ${className}`}
      >
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#4a5263]" aria-hidden="true" />
        <span>No Sync</span>
      </span>
    );
  }

  const style = JOB_STYLES[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${style.pill} ${className}`}
    >
      <span
        className={`h-1.5 w-1.5 shrink-0 rounded-full ${style.dot} ${style.pulse ? "animate-pulse" : ""}`}
        aria-hidden="true"
      />
      <span>{formatJobStatusLabel(status)}</span>
      {hasError && status !== "FAILED" ? (
        <span
          className="ml-0.5 h-1.5 w-1.5 rounded-full bg-[#d99a2b]"
          title="Warning recorded on last sync"
          aria-label="Warning"
        />
      ) : null}
    </span>
  );
}
