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
      className={`inline-flex min-h-[28px] items-center gap-1.5 rounded-md border border-[#232732] bg-[#171a21] px-2 py-0.5 font-mono text-[11px] text-[#9aa3b2] transition-colors hover:border-[#343b4a] hover:text-[#f3f4f6] ${className}`}
    >
      <span className="truncate">{label ?? value}</span>
      {copied ? (
        <Check className="h-3 w-3 shrink-0 text-[#59c191]" aria-hidden="true" />
      ) : (
        <Copy className="h-3 w-3 shrink-0 text-[#858e9e]" aria-hidden="true" />
      )}
    </button>
  );
}
