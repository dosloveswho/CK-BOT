"use client";

import { useEffect, useState } from "react";
import Image from "next/image";

interface UserAvatarProps {
  src: string;
  alt: string;
  size?: number;
  className?: string;
}

function extractInitial(text: string): string {
  const cleaned = text.replace(/\s+avatar$/i, "").trim();
  return (cleaned[0] || "?").toUpperCase();
}

export function UserAvatar({ src, alt, size = 32, className = "" }: UserAvatarProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const style = { width: size, height: size };

  if (!src || failed) {
    return (
      <span
        role="img"
        aria-label={alt}
        style={style}
        className={`inline-flex shrink-0 items-center justify-center rounded-full border border-[#2c2b28] bg-[#181816] font-mono text-[11px] font-semibold text-[#ece8df] ${className}`}
      >
        {extractInitial(alt)}
      </span>
    );
  }

  return (
    <Image
      src={src}
      alt={alt}
      width={size}
      height={size}
      unoptimized
      onError={() => setFailed(true)}
      style={style}
      className={`shrink-0 rounded-full border border-[#2c2b28] object-cover ${className}`}
    />
  );
}
