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
    <div className="no-scrollbar -mx-4 mt-3 overflow-x-auto border-b border-[#2c2b28] px-4 sm:mx-0 sm:px-0">
      <nav aria-label="Staff sections" className="inline-flex min-w-max flex-nowrap items-stretch gap-5">
        {TABS.map((tab) => {
          const isActive = tab.key === active;
          return (
            <Link
              key={tab.key}
              href={tab.href}
              aria-current={isActive ? "page" : undefined}
              className={`-mb-px inline-flex min-h-[42px] shrink-0 items-center whitespace-nowrap border-b-2 text-xs font-medium transition-colors sm:min-h-[36px] ${
                isActive
                  ? "border-[#ece8df] text-[#ece8df]"
                  : "border-transparent text-[#b4afa3] hover:text-[#ece8df]"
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
