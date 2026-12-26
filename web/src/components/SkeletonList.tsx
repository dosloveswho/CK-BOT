interface SkeletonListProps {
  rows?: number;
  className?: string;
}

export function SkeletonList({ rows = 4, className = "" }: SkeletonListProps) {
  const count = Math.max(1, Math.min(12, rows));
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading content"
      className={`dossier-card space-y-3 p-4 sm:p-5 ${className}`}
    >
      {Array.from({ length: count }).map((_, index) => (
        <div
          key={index}
          className="flex animate-pulse items-center justify-between gap-4 rounded-lg border border-[#232732]/60 bg-[#171a21]/80 px-4 py-3.5"
        >
          <div className="min-w-0 flex-1 space-y-2">
            <div className="h-3.5 w-40 max-w-[65%] rounded bg-[#232732]" />
            <div className="h-2.5 w-64 max-w-[85%] rounded bg-[#1e232e]" />
          </div>
          <div className="hidden h-7 w-20 shrink-0 rounded-md bg-[#232732] sm:block" />
        </div>
      ))}
    </div>
  );
}
