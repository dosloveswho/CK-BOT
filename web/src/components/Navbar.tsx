"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Loader2, LogOut, Menu, ShieldCheck, X } from "lucide-react";
import type { SessionUser } from "@/lib/types";
import { DiscordMark } from "./DiscordMark";
import { FactionCrest } from "./FactionCrest";
import { UserAvatar } from "./UserAvatar";

interface NavbarProps {
  factionName: string;
  user: SessionUser | null;
}

function getSafeLoginNext(pathname: string | null): string {
  if (!pathname || !pathname.startsWith("/")) return "/apply";
  if (
    pathname === "/" ||
    pathname.startsWith("/apply") ||
    pathname.startsWith("/roles") ||
    pathname.startsWith("/rules") ||
    pathname.startsWith("/roster") ||
    pathname.startsWith("/loa") ||
    pathname.startsWith("/staff")
  ) {
    return pathname;
  }
  return "/apply";
}

export function Navbar({ factionName, user }: NavbarProps) {
  const pathname = usePathname();
  const [loggingOut, setLoggingOut] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [pendingStaffCount, setPendingStaffCount] = useState<number>(0);

  const isApplyActive = pathname === "/apply" || pathname.startsWith("/apply/");
  const isRolesActive = pathname === "/roles" || pathname.startsWith("/roles/");
  const isRulesActive = pathname === "/rules" || pathname.startsWith("/rules/");
  const isRosterActive = pathname === "/roster";
  const isLoaActive = pathname === "/loa" || pathname.startsWith("/loa/");
  const isStaffActive = pathname === "/staff" || pathname.startsWith("/staff/");

  // Close mobile drawer whenever route changes.
  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  // Close mobile drawer on Escape and prevent background scrolling.
  useEffect(() => {
    if (!mobileOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMobileOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [mobileOpen]);

  // Badge refresh: once on mount, 30s visible-tab interval, plus "ck-badge-refresh" events.
  useEffect(() => {
    if (!user?.isStaff) {
      setPendingStaffCount(0);
      return;
    }
    let cancelled = false;
    const loadBadge = async () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") {
        return;
      }
      try {
        const res = await fetch("/api/staff/badge", {
          cache: "no-store",
          credentials: "same-origin",
        });
        if (!res.ok) return;
        const json = (await res.json()) as { total?: number };
        if (!cancelled && typeof json.total === "number") {
          setPendingStaffCount(json.total);
        }
      } catch {
        // Ignore badge polling hiccups silently.
      }
    };

    const handleRefreshEvent = () => {
      void loadBadge();
    };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        void loadBadge();
      }
    };

    void loadBadge();
    const timer = window.setInterval(() => void loadBadge(), 30_000);
    window.addEventListener("ck-badge-refresh", handleRefreshEvent);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("ck-badge-refresh", handleRefreshEvent);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [user?.isStaff]);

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
  const loginHref = `/api/auth/login?next=${encodeURIComponent(getSafeLoginNext(pathname))}`;

  const navItems: Array<{ href: string; label: string; active: boolean; show: boolean; staff?: boolean }> = [
    { href: "/apply", label: "Apply", active: isApplyActive, show: !user?.hasFactionRole },
    { href: "/roles", label: "Roles", active: isRolesActive, show: true },
    { href: "/loa", label: "Leave of Absence", active: isLoaActive, show: Boolean(user?.hasFactionRole) },
    { href: "/rules", label: "Rules", active: isRulesActive, show: true },
    { href: "/roster", label: "Roster", active: isRosterActive, show: true },
    { href: "/staff", label: "Staff", active: isStaffActive, show: Boolean(user?.isStaff), staff: true },
  ];

  const badgeLabel = pendingStaffCount > 99 ? "99+" : String(pendingStaffCount);

  return (
    <header className="sticky top-0 z-40 border-b border-[#232732] bg-[#0a0b0e]/85 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-5 lg:gap-6">
          <Link
            href="/"
            className="group flex min-w-0 items-center gap-2.5 text-[#f3f4f6] transition-opacity hover:opacity-90"
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#232732] bg-[#111318] text-[#d99a2b] transition-colors group-hover:border-[#343b4a]">
              <FactionCrest className="h-4.5 w-4.5" />
            </span>
            <span className="truncate text-sm font-semibold tracking-tight sm:text-base">
              {factionName}
            </span>
          </Link>

          <nav aria-label="Primary" className="hidden items-center gap-1 md:flex">
            {navItems
              .filter((item) => item.show)
              .map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={item.active ? "page" : undefined}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                    item.active
                      ? "bg-[#171a21] text-[#f3f4f6]"
                      : "text-[#9aa3b2] hover:bg-[#111318] hover:text-[#f3f4f6]"
                  }`}
                >
                  {item.staff ? (
                    <ShieldCheck className="h-3.5 w-3.5 text-[#d99a2b]" aria-hidden="true" />
                  ) : null}
                  <span>{item.label}</span>
                  {item.staff && pendingStaffCount > 0 ? (
                    <span className="rounded-full bg-[#d99a2b] px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none text-[#0a0b0e]">
                      {badgeLabel}
                    </span>
                  ) : null}
                </Link>
              ))}
          </nav>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {user ? (
            <>
              <div className="flex items-center gap-2 rounded-full border border-[#232732] bg-[#111318] py-1 pl-1.5 pr-2.5 sm:pr-3">
                <UserAvatar src={user.avatarUrl} alt={`${displayName} avatar`} size={24} />
                <span className="hidden max-w-[140px] truncate text-xs font-medium text-[#f3f4f6] sm:inline">
                  {displayName}
                </span>
                {user.isStaff ? (
                  <span className="hidden rounded border border-[#d99a2b]/30 bg-[#d99a2b]/10 px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider text-[#e7b455] lg:inline">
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
                className="hidden h-9 items-center gap-1.5 rounded-lg border border-[#232732] bg-[#111318] px-2.5 text-xs font-medium text-[#9aa3b2] transition-colors hover:border-[#343b4a] hover:text-[#f3f4f6] disabled:opacity-50 md:inline-flex"
              >
                {loggingOut ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>Logout</span>
              </button>
            </>
          ) : (
            <a
              href={loginHref}
              className="hidden h-9 items-center gap-2 rounded-lg border border-[#343b4a] bg-[#171a21] px-3.5 text-sm font-medium text-[#f3f4f6] transition-colors hover:border-[#546078] hover:bg-[#1c2029] md:inline-flex"
            >
              <DiscordMark className="h-4 w-4 text-[#9aa3b2]" />
              <span>Sign in</span>
            </a>
          )}

          {/* Mobile Hamburger Trigger */}
          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-expanded={mobileOpen}
            aria-controls="mobile-nav-drawer"
            aria-label={mobileOpen ? "Close navigation menu" : "Open navigation menu"}
            className="relative inline-flex h-11 w-11 items-center justify-center rounded-lg border border-[#232732] bg-[#111318] text-[#f3f4f6] transition-colors hover:border-[#343b4a] md:hidden"
          >
            {mobileOpen ? (
              <X className="h-5 w-5" aria-hidden="true" />
            ) : (
              <Menu className="h-5 w-5" aria-hidden="true" />
            )}
            {!mobileOpen && user?.isStaff && pendingStaffCount > 0 ? (
              <span
                className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-[#d99a2b]"
                aria-label={`${pendingStaffCount} pending staff items`}
              />
            ) : null}
          </button>
        </div>
      </div>

      {/* Mobile Slide-Down Drawer */}
      {mobileOpen ? (
        <>
          <div
            aria-hidden="true"
            className="fixed inset-x-0 bottom-0 top-16 z-30 bg-[#040507]/70 backdrop-blur-[2px] md:hidden"
            onClick={() => setMobileOpen(false)}
          />
          <nav
            id="mobile-nav-drawer"
            aria-label="Mobile navigation"
            className="relative z-40 border-t border-[#232732] bg-[#0e1015] px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 shadow-2xl md:hidden"
          >
            <div className="space-y-1">
              {navItems
                .filter((item) => item.show)
                .map((item) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={item.active ? "page" : undefined}
                    onClick={() => setMobileOpen(false)}
                    className={`flex min-h-[44px] items-center justify-between rounded-lg px-3.5 text-sm font-medium transition-colors ${
                      item.active
                        ? "bg-[#171a21] text-[#f3f4f6]"
                        : "text-[#9aa3b2] hover:bg-[#14171f] hover:text-[#f3f4f6]"
                    }`}
                  >
                    <span className="inline-flex items-center gap-2.5">
                      {item.staff ? (
                        <ShieldCheck className="h-4 w-4 text-[#d99a2b]" aria-hidden="true" />
                      ) : null}
                      <span>{item.label}</span>
                    </span>
                    {item.staff && pendingStaffCount > 0 ? (
                      <span className="rounded-full bg-[#d99a2b] px-2 py-0.5 font-mono text-[11px] font-bold leading-none text-[#0a0b0e]">
                        {badgeLabel}
                      </span>
                    ) : null}
                  </Link>
                ))}
            </div>

            <div className="mt-3 border-t border-[#232732] pt-3">
              {user ? (
                <div className="space-y-2">
                  <div className="flex items-center gap-2.5 px-3 py-1">
                    <UserAvatar src={user.avatarUrl} alt={`${displayName} avatar`} size={28} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium text-[#f3f4f6]">
                        {displayName}
                      </div>
                      <div className="truncate font-mono text-[11px] text-[#858e9e]">
                        @{user.username}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleLogout}
                    disabled={loggingOut}
                    className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-[#232732] bg-[#14171f] px-4 text-sm font-medium text-[#f3f4f6] transition-colors hover:border-[#343b4a] disabled:opacity-50"
                  >
                    {loggingOut ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <LogOut className="h-4 w-4 text-[#9aa3b2]" aria-hidden="true" />
                    )}
                    <span>Sign out</span>
                  </button>
                </div>
              ) : (
                <a
                  href={loginHref}
                  className="dossier-btn-primary min-h-[44px] w-full px-4 text-sm"
                >
                  <DiscordMark className="h-4 w-4" />
                  <span>Sign in with Discord</span>
                </a>
              )}
            </div>
          </nav>
        </>
      ) : null}
    </header>
  );
}
