"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Loader2, LogOut, Menu, X } from "lucide-react";
import type { SessionUser } from "@/lib/types";
import { DiscordMark } from "./DiscordMark";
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

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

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
    <header className="sticky top-0 z-40 border-b border-[#2c2b28] bg-[#111110]/95 backdrop-blur-sm">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-7">
          <Link
            href="/"
            className="truncate font-display text-xl font-bold uppercase tracking-[0.04em] text-[#ece8df] transition-colors hover:text-[#b4afa3]"
          >
            {factionName}
          </Link>

          <nav aria-label="Primary" className="hidden h-14 items-stretch gap-5 md:flex">
            {navItems
              .filter((item) => item.show)
              .map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={item.active ? "page" : undefined}
                  className={`inline-flex items-center gap-1.5 border-b-2 text-sm font-medium transition-colors ${
                    item.active
                      ? "border-[#ece8df] text-[#ece8df]"
                      : "border-transparent text-[#b4afa3] hover:text-[#ece8df]"
                  }`}
                >
                  <span>{item.label}</span>
                  {item.staff && pendingStaffCount > 0 ? (
                    <span className="font-mono text-[11px] font-medium text-[#d1b470]">
                      ({badgeLabel})
                    </span>
                  ) : null}
                </Link>
              ))}
          </nav>
        </div>

        <div className="flex shrink-0 items-center gap-3">
          {user ? (
            <>
              <div className="flex items-center gap-2">
                <UserAvatar src={user.avatarUrl} alt={`${displayName} avatar`} size={24} />
                <span className="hidden max-w-[140px] truncate text-xs font-medium text-[#ece8df] sm:inline">
                  {displayName}
                </span>
                {user.isStaff ? (
                  <span className="hidden text-[11px] uppercase tracking-wide text-[#d1b470] lg:inline">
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
                className="hidden h-8 items-center gap-1.5 rounded-[2px] border border-[#2c2b28] px-2.5 text-xs font-medium text-[#b4afa3] transition-colors hover:border-[#45433e] hover:text-[#ece8df] disabled:opacity-50 md:inline-flex"
              >
                {loggingOut ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>Sign out</span>
              </button>
            </>
          ) : (
            <a
              href={loginHref}
              className="hidden h-8 items-center gap-2 rounded-[2px] border border-[#45433e] px-3 text-xs font-medium text-[#ece8df] transition-colors hover:border-[#ece8df] hover:bg-[#181816] md:inline-flex"
            >
              <DiscordMark className="h-3.5 w-3.5" />
              <span>Sign in</span>
            </a>
          )}

          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-expanded={mobileOpen}
            aria-controls="mobile-nav-drawer"
            aria-label={mobileOpen ? "Close navigation menu" : "Open navigation menu"}
            className="relative inline-flex h-11 w-11 items-center justify-center rounded-[2px] border border-[#2c2b28] text-[#ece8df] transition-colors hover:border-[#45433e] md:hidden"
          >
            {mobileOpen ? (
              <X className="h-5 w-5" aria-hidden="true" />
            ) : (
              <Menu className="h-5 w-5" aria-hidden="true" />
            )}
            {!mobileOpen && user?.isStaff && pendingStaffCount > 0 ? (
              <span
                className="absolute right-1.5 top-1.5 font-mono text-[10px] font-medium leading-none text-[#d1b470]"
                aria-label={`${pendingStaffCount} pending staff items`}
              >
                {badgeLabel}
              </span>
            ) : null}
          </button>
        </div>
      </div>

      {mobileOpen ? (
        <>
          <div
            aria-hidden="true"
            className="fixed inset-x-0 bottom-0 top-14 z-30 bg-[#0b0b0a]/75 backdrop-blur-[2px] md:hidden"
            onClick={() => setMobileOpen(false)}
          />
          <nav
            id="mobile-nav-drawer"
            aria-label="Mobile navigation"
            className="relative z-40 border-t border-[#2c2b28] bg-[#141412] px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2 md:hidden"
          >
            <div className="divide-y divide-[#2c2b28]">
              {navItems
                .filter((item) => item.show)
                .map((item) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={item.active ? "page" : undefined}
                    onClick={() => setMobileOpen(false)}
                    className={`flex min-h-[44px] items-center justify-between text-sm font-medium transition-colors ${
                      item.active ? "text-[#ece8df]" : "text-[#b4afa3] hover:text-[#ece8df]"
                    }`}
                  >
                    <span className={item.active ? "border-l-2 border-[#ece8df] pl-2.5" : ""}>
                      {item.label}
                    </span>
                    {item.staff && pendingStaffCount > 0 ? (
                      <span className="font-mono text-xs text-[#d1b470]">{badgeLabel}</span>
                    ) : null}
                  </Link>
                ))}
            </div>

            <div className="mt-3 border-t border-[#2c2b28] pt-3">
              {user ? (
                <div className="space-y-2.5">
                  <div className="flex items-center gap-2.5 py-1">
                    <UserAvatar src={user.avatarUrl} alt={`${displayName} avatar`} size={28} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium text-[#ece8df]">
                        {displayName}
                      </div>
                      <div className="truncate font-mono text-[11px] text-[#8f8a7f]">
                        @{user.username}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleLogout}
                    disabled={loggingOut}
                    className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[2px] border border-[#2c2b28] bg-[#181816] px-4 text-sm font-medium text-[#ece8df] transition-colors hover:border-[#45433e] disabled:opacity-50"
                  >
                    {loggingOut ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <LogOut className="h-4 w-4 text-[#b4afa3]" aria-hidden="true" />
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
