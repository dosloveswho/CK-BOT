"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { FileText, Loader2, LogOut, ShieldCheck } from "lucide-react";
import type { SessionUser } from "@/lib/types";
import { DiscordMark } from "./DiscordMark";

interface NavbarProps {
  factionName: string;
  user: SessionUser | null;
}

export function Navbar({ factionName, user }: NavbarProps) {
  const pathname = usePathname();
  const [loggingOut, setLoggingOut] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [pendingStaffCount, setPendingStaffCount] = useState<number>(0);

  const isApplyActive = pathname === "/apply" || pathname.startsWith("/apply/");
  const isRolesActive = pathname === "/roles" || pathname.startsWith("/roles/");
  const isRulesActive = pathname === "/rules" || pathname.startsWith("/rules/");
  const isRosterActive = pathname === "/roster";
  const isStaffActive = pathname === "/staff" || pathname.startsWith("/staff/");

  useEffect(() => {
    if (!user?.isStaff) {
      setPendingStaffCount(0);
      return;
    }
    let cancelled = false;
    const loadBadge = async () => {
      try {
        const res = await fetch("/api/staff/badge", { cache: "no-store", credentials: "same-origin" });
        if (!res.ok) return;
        const json = (await res.json()) as { total?: number };
        if (!cancelled && typeof json.total === "number") {
          setPendingStaffCount(json.total);
        }
      } catch {
        // Ignore badge polling hiccups silently.
      }
    };
    void loadBadge();
    const timer = window.setInterval(() => void loadBadge(), 30_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [user?.isStaff, pathname]);

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await fetch("/api/auth/logout", {
        method: "POST",
        credentials: "same-origin",
      });
    } finally {
      window.location.assign("/");
    }
  };

  const displayName = user?.globalName?.trim() || user?.username || "";
  const initial = (displayName[0] || "?").toUpperCase();

  return (
    <header className="sticky top-0 z-40 border-b border-[#232732] bg-[#0a0b0e]/85 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-6">
          <Link
            href="/"
            className="group flex min-w-0 items-center gap-2.5 text-[#f3f4f6] transition-opacity hover:opacity-90"
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#232732] bg-[#111318] text-[#d99a2b] transition-colors group-hover:border-[#343b4a]">
              <FileText className="h-4 w-4" aria-hidden="true" />
            </span>
            <span className="truncate text-sm font-semibold tracking-tight sm:text-base">
              {factionName}
            </span>
          </Link>

          <nav aria-label="Primary" className="flex items-center gap-1">
            {!user?.hasFactionRole ? (
              <Link
                href="/apply"
                className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                  isApplyActive
                    ? "bg-[#171a21] text-[#f3f4f6]"
                    : "text-[#9aa3b2] hover:bg-[#111318] hover:text-[#f3f4f6]"
                }`}
              >
                Apply
              </Link>
            ) : null}
            <Link
              href="/roles"
              className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                isRolesActive
                  ? "bg-[#171a21] text-[#f3f4f6]"
                  : "text-[#9aa3b2] hover:bg-[#111318] hover:text-[#f3f4f6]"
              }`}
            >
              Roles
            </Link>
            <Link
              href="/rules"
              className={`hidden rounded-lg px-3 py-1.5 text-sm font-medium transition-colors sm:inline-block ${
                isRulesActive
                  ? "bg-[#171a21] text-[#f3f4f6]"
                  : "text-[#9aa3b2] hover:bg-[#111318] hover:text-[#f3f4f6]"
              }`}
            >
              Rules
            </Link>
            <Link
              href="/roster"
              className={`hidden rounded-lg px-3 py-1.5 text-sm font-medium transition-colors md:inline-block ${
                isRosterActive
                  ? "bg-[#171a21] text-[#f3f4f6]"
                  : "text-[#9aa3b2] hover:bg-[#111318] hover:text-[#f3f4f6]"
              }`}
            >
              Roster
            </Link>
            {user?.isStaff ? (
              <Link
                href="/staff"
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                  isStaffActive
                    ? "bg-[#171a21] text-[#f3f4f6]"
                    : "text-[#9aa3b2] hover:bg-[#111318] hover:text-[#f3f4f6]"
                }`}
              >
                <ShieldCheck className="h-3.5 w-3.5 text-[#d99a2b]" aria-hidden="true" />
                <span>Staff</span>
                {pendingStaffCount > 0 ? (
                  <span className="rounded-full bg-[#d99a2b] px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none text-[#0a0b0e]">
                    {pendingStaffCount > 99 ? "99+" : pendingStaffCount}
                  </span>
                ) : null}
              </Link>
            ) : null}
          </nav>
        </div>

        <div className="flex shrink-0 items-center gap-2.5">
          {user ? (
            <>
              <div className="flex items-center gap-2 rounded-full border border-[#232732] bg-[#111318] py-1 pl-1.5 pr-3">
                {!avatarFailed && user.avatarUrl ? (
                  <Image
                    src={user.avatarUrl}
                    alt={`${displayName} avatar`}
                    width={24}
                    height={24}
                    unoptimized
                    onError={() => setAvatarFailed(true)}
                    className="h-6 w-6 rounded-full border border-[#232732] object-cover"
                  />
                ) : (
                  <span className="flex h-6 w-6 items-center justify-center rounded-full border border-[#232732] bg-[#171a21] font-mono text-[11px] font-semibold text-[#9aa3b2]">
                    {initial}
                  </span>
                )}
                <span className="hidden max-w-[140px] truncate text-xs font-medium text-[#f3f4f6] sm:inline">
                  {displayName}
                </span>
                {user.isStaff ? (
                  <span className="hidden rounded border border-[#d99a2b]/30 bg-[#d99a2b]/10 px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider text-[#e7b455] md:inline">
                    Staff
                  </span>
                ) : null}
              </div>

              <button
                type="button"
                onClick={handleLogout}
                disabled={loggingOut}
                title="Sign out"
                aria-label="Sign out"
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#232732] bg-[#111318] px-2.5 text-xs font-medium text-[#9aa3b2] transition-colors hover:border-[#343b4a] hover:text-[#f3f4f6] disabled:opacity-50"
              >
                {loggingOut ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <LogOut className="h-3.5 w-3.5" />
                )}
                <span className="hidden sm:inline">Logout</span>
              </button>
            </>
          ) : (
            <a
              href="/api/auth/login?next=/apply"
              className="inline-flex items-center gap-2 rounded-lg border border-[#343b4a] bg-[#171a21] px-3.5 py-1.5 text-xs font-medium text-[#f3f4f6] transition-colors hover:border-[#546078] hover:bg-[#1e222b] sm:text-sm"
            >
              <DiscordMark className="h-4 w-4 text-[#9aa3b2]" />
              <span>Sign in</span>
            </a>
          )}
        </div>
      </div>
    </header>
  );
}
