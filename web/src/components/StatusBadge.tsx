import { formatStatusLabel } from "@/lib/formatting";
import type { ApplicationStatus } from "@/lib/types";

const STATUS_STYLES: Record<ApplicationStatus, string> = {
  PENDING: "border border-[#c4a35a]/60 px-2 py-0.5 text-[#d1b470]",
  APPROVED: "text-[#a8b482]",
  REJECTED: "border border-[#9e3535]/70 px-2 py-0.5 text-[#d46a6a]",
  CK: "border border-[#9e3535] px-2 py-0.5 text-[#d46a6a]",
  DECLINED: "text-[#8f8a7f]",
  ORPHANED: "text-[#8f8a7f]",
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
      className={`inline-flex items-center rounded-[2px] text-[11px] font-medium uppercase tracking-wide ${style} ${className}`}
    >
      {formatStatusLabel(status)}
    </span>
  );
}
