import { formatStatusLabel } from "@/lib/formatting";
import type { ApplicationStatus } from "@/lib/types";

interface StatusStyle {
  dot: string;
  pill: string;
}

const STATUS_STYLES: Record<ApplicationStatus, StatusStyle> = {
  PENDING: {
    dot: "bg-[#d99a2b]",
    pill: "border-[#d99a2b]/30 bg-[#d99a2b]/10 text-[#e7b455]",
  },
  APPROVED: {
    dot: "bg-[#34a874]",
    pill: "border-[#34a874]/30 bg-[#34a874]/10 text-[#59c191]",
  },
  REJECTED: {
    dot: "bg-[#d94f56]",
    pill: "border-[#d94f56]/30 bg-[#d94f56]/10 text-[#e6787d]",
  },
  CK: {
    dot: "bg-[#b43b40]",
    pill: "border-[#b43b40]/45 bg-[#b43b40]/15 text-[#df7b7f]",
  },
  DECLINED: {
    dot: "bg-[#788296]",
    pill: "border-[#788296]/30 bg-[#788296]/10 text-[#a5aebf]",
  },
  ORPHANED: {
    dot: "bg-[#788296]",
    pill: "border-[#788296]/30 bg-[#788296]/10 text-[#a5aebf]",
  },
};

export function StatusBadge({
  status,
  className = "",
}: {
  status: ApplicationStatus;
  className?: string;
}) {
  const style = STATUS_STYLES[status] ?? STATUS_STYLES.ORPHANED;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium tracking-wide ${style.pill} ${className}`}
    >
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${style.dot}`} aria-hidden="true" />
      <span>{formatStatusLabel(status)}</span>
    </span>
  );
}
