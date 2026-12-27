import Link from "next/link";
import { DiscordMark } from "./DiscordMark";

interface StaffAuthGateProps {
  mode: "signin" | "forbidden";
  nextPath: string;
  message?: string;
}

function sanitizeLoginNext(raw: string): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) {
    return "/staff";
  }
  return raw;
}

export function StaffAuthGate({ mode, nextPath, message }: StaffAuthGateProps) {
  const safeNext = sanitizeLoginNext(nextPath);

  if (mode === "signin") {
    return (
      <section className="mx-auto max-w-md border-t-2 border-[#2c2b28] pt-8">
        <h1 className="font-display text-3xl font-bold uppercase tracking-tight text-[#ece8df]">
          Staff Sign In
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-[#b4afa3]">
          {message || "Sign in with an authorized Discord staff account to view this page."}
        </p>
        <div className="mt-6">
          <a
            href={`/api/auth/login?next=${encodeURIComponent(safeNext)}`}
            className="dossier-btn-primary min-h-[44px] w-full px-5 text-sm sm:w-auto"
          >
            <DiscordMark className="h-4 w-4" />
            <span>Sign in with Discord</span>
          </a>
        </div>
      </section>
    );
  }

  return (
    <section className="mx-auto max-w-md border-t-2 border-[#9e3535] pt-8">
      <h1 className="font-display text-3xl font-bold uppercase tracking-tight text-[#ece8df]">
        Access Restricted
      </h1>
      <p className="mt-2 text-sm leading-relaxed text-[#b4afa3]">
        {message || "You do not have the required staff role to view this section."}
      </p>
      <div className="mt-6 flex flex-col gap-3 sm:flex-row">
        <Link
          href="/roles"
          className="inline-flex min-h-[44px] items-center justify-center rounded-[2px] border border-[#2c2b28] bg-[#181816] px-4 text-sm font-medium text-[#ece8df] transition-colors hover:border-[#45433e] hover:bg-[#1e1e1b]"
        >
          Go to Roles
        </Link>
        <Link
          href="/"
          className="inline-flex min-h-[44px] items-center justify-center px-3 text-sm text-[#b4afa3] underline-offset-4 hover:text-[#ece8df] hover:underline"
        >
          Home
        </Link>
      </div>
    </section>
  );
}
