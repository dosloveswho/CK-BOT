import Link from "next/link";

export type StaffTabKey = "applications" | "roles" | "roster" | "blacklist" | "settings";

const TABS: Array<{ key: StaffTabKey; label: string; href: string }> = [
  { key: "applications", label: "Applications", href: "/staff" },
  { key: "roles", label: "Role Requests", href: "/staff/roles" },
  { key: "roster", label: "Roster", href: "/staff/roster" },
  { key: "blacklist", label: "Blacklist", href: "/staff/blacklist" },
  { key: "settings", label: "Settings", href: "/staff/settings" },
];

export function StaffTabs({ active }: { active: StaffTabKey }) {
  return (
    <nav
      aria-label="Staff sections"
      className="mt-3 flex flex-wrap items-center gap-1 rounded-lg border border-[#232732] bg-[#111318] p-1"
    >
      {TABS.map((tab) => {
        const isActive = tab.key === active;
        return (
          <Link
            key={tab.key}
            href={tab.href}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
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
  );
}
