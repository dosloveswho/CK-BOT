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
      className={`divide-y divide-[#2c2b28] border-y border-[#2c2b28] ${className}`}
    >
      {Array.from({ length: count }).map((_, index) => (
        <div
          key={index}
          className="flex animate-pulse items-center justify-between gap-4 py-4"
        >
          <div className="min-w-0 flex-1 space-y-2">
            <div className="h-3.5 w-44 max-w-[65%] rounded-[2px] bg-[#1e1e1b]" />
            <div className="h-2.5 w-64 max-w-[85%] rounded-[2px] bg-[#181816]" />
          </div>
          <div className="hidden h-6 w-20 shrink-0 rounded-[2px] bg-[#1e1e1b] sm:block" />
        </div>
      ))}
    </div>
  );
}
