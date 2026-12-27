import Link from "next/link";

export type StaffTabKey =
  | "applications"
  | "roles"
  | "roster"
  | "blacklist"
  | "loa"
  | "compliance"
  | "news"
  | "logs"
  | "settings";

const TABS: Array<{ key: StaffTabKey; label: string; href: string }> = [
  { key: "applications", label: "Applications", href: "/staff" },
  { key: "roles", label: "Role Requests", href: "/staff/roles" },
  { key: "roster", label: "Roster", href: "/staff/roster" },
  { key: "loa", label: "LOA", href: "/staff/loa" },
  { key: "compliance", label: "Compliance", href: "/staff/compliance" },
  { key: "news", label: "News", href: "/staff/announcements" },
  { key: "logs", label: "Logs", href: "/staff/logs" },
  { key: "blacklist", label: "Blacklist", href: "/staff/blacklist" },
  { key: "settings", label: "Settings", href: "/staff/settings" },
];

export function StaffTabs({ active }: { active: StaffTabKey }) {
  return (
    <div className="no-scrollbar -mx-4 mt-3 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <nav
        aria-label="Staff sections"
        className="inline-flex min-w-max flex-nowrap items-center gap-1 rounded-lg border border-[#232732] bg-[#111318] p-1"
      >
        {TABS.map((tab) => {
          const isActive = tab.key === active;
          return (
            <Link
              key={tab.key}
              href={tab.href}
              aria-current={isActive ? "page" : undefined}
              className={`inline-flex min-h-[38px] shrink-0 items-center whitespace-nowrap rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors sm:min-h-[34px] ${
                isActive
                  ? "bg-[#1c2029] text-[#f3f4f6]"
                  : "text-[#9aa3b2] hover:bg-[#171a21] hover:text-[#f3f4f6]"
              }`}
            >
              {tab.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
