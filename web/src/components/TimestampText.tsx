"use client";

import { useEffect, useState } from "react";
import { formatDateTime, formatRelativeTime } from "@/lib/formatting";

interface TimestampTextProps {
  iso?: string | null;
  mode?: "datetime" | "relative" | "both";
  className?: string;
}

function formatUtcFallback(iso?: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toISOString().slice(0, 16).replace("T", " ") + " UTC";
}

export function TimestampText({
  iso,
  mode = "datetime",
  className = "",
}: TimestampTextProps) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!iso) {
    return <span className={className}>—</span>;
  }

  if (!mounted) {
    return (
      <time
        dateTime={iso}
        className={className}
        suppressHydrationWarning
      >
        {formatUtcFallback(iso)}
      </time>
    );
  }

  const full = formatDateTime(iso);
  const relative = formatRelativeTime(iso);

  if (mode === "relative") {
    return (
      <time
        dateTime={iso}
        title={full}
        className={className}
        suppressHydrationWarning
      >
        {relative}
      </time>
    );
  }

  if (mode === "both") {
    return (
      <time
        dateTime={iso}
        title={full}
        className={className}
        suppressHydrationWarning
      >
        {full} <span className="text-[#697282]">({relative})</span>
      </time>
    );
  }

  return (
    <time
      dateTime={iso}
      title={relative}
      className={className}
      suppressHydrationWarning
    >
      {full}
    </time>
  );
}
