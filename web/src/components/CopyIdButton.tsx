"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";

interface CopyIdButtonProps {
  value: string;
  label?: string;
  className?: string;
}

export function CopyIdButton({ value, label, className = "" }: CopyIdButtonProps) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => {
        setCopied(false);
        timerRef.current = null;
      }, 1500);
    } catch {
      // Ignore clipboard failures in restricted browsers.
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      aria-label={copied ? `Copied ${label || value}` : `Copy ${label || value}`}
      title={copied ? "Copied" : `Copy ${label || value}`}
      className={`inline-flex min-h-[26px] items-center gap-1.5 rounded-[2px] border border-[#2c2b28] bg-[#141412] px-1.5 py-0.5 font-mono text-[11px] text-[#b4afa3] transition-colors hover:border-[#45433e] hover:text-[#ece8df] ${className}`}
    >
      <span className="truncate">{label ?? value}</span>
      {copied ? (
        <Check className="h-3 w-3 shrink-0 text-[#a8b482]" aria-hidden="true" />
      ) : (
        <Copy className="h-3 w-3 shrink-0 text-[#8f8a7f]" aria-hidden="true" />
      )}
    </button>
  );
}
