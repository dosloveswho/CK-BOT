import Link from "next/link";
import { ShieldAlert, ShieldCheck } from "lucide-react";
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
      <section className="dossier-card mx-auto max-w-lg p-7 text-center sm:p-10">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-[#232732] bg-[#171a21] text-[#d99a2b]">
          <ShieldCheck className="h-5 w-5" aria-hidden="true" />
        </div>
        <h1 className="mt-5 text-xl font-semibold tracking-tight text-[#f3f4f6]">
          Staff Sign-In Required
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-[#9aa3b2]">
          {message ||
            "Sign in with an authorized Discord staff account to access recruitment reviews, roster controls, and portal settings."}
        </p>
        <div className="mt-7">
          <a
            href={`/api/auth/login?next=${encodeURIComponent(safeNext)}`}
            className="dossier-btn-primary min-h-[44px] w-full px-5 py-2.5 text-sm sm:w-auto"
          >
            <DiscordMark className="h-4 w-4" />
            <span>Sign in as Staff</span>
          </a>
        </div>
      </section>
    );
  }

  return (
    <section className="dossier-card mx-auto max-w-lg p-7 text-center sm:p-10">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-[#b43b40]/45 bg-[#b43b40]/15 text-[#e6787d]">
        <ShieldAlert className="h-5 w-5" aria-hidden="true" />
      </div>
      <h1 className="mt-5 text-xl font-semibold tracking-tight text-[#f3f4f6]">
        Access Restricted
      </h1>
      <p className="mt-2 text-sm leading-relaxed text-[#9aa3b2]">
        {message || "You do not have the required staff role to view this section."}
      </p>
      <div className="mt-7 flex flex-col justify-center gap-2.5 sm:flex-row">
        <Link
          href="/roles"
          className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-[#343b4a] bg-[#171a21] px-4 py-2 text-sm font-medium text-[#f3f4f6] transition-colors hover:bg-[#1c2029]"
        >
          Go to Portal
        </Link>
        <Link
          href="/"
          className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-[#232732] bg-[#111318] px-4 py-2 text-sm font-medium text-[#9aa3b2] transition-colors hover:border-[#343b4a] hover:text-[#f3f4f6]"
        >
          Back Home
        </Link>
      </div>
    </section>
  );
}
