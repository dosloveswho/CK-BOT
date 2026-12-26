"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertCircle, Ban, CheckCircle2, Loader2, ShieldAlert, Trash2 } from "lucide-react";
import type { ApiErrorResponse, BlacklistRow, SessionUser } from "@/lib/types";
import { DiscordMark } from "./DiscordMark";
import { StaffTabs } from "./StaffTabs";
import { TimestampText } from "./TimestampText";

export function StaffBlacklistClient({ initialUser }: { initialUser: SessionUser | null }) {
  const [user, setUser] = useState<SessionUser | null>(initialUser);
  const [items, setItems] = useState<BlacklistRow[]>([]);
  const [loading, setLoading] = useState(Boolean(initialUser));
  const [forbidden, setForbidden] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [userId, setUserId] = useState("");
  const [characterName, setCharacterName] = useState("");
  const [reason, setReason] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const loadList = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    setForbidden(null);
    try {
      const res = await fetch("/api/staff/blacklist", { cache: "no-store", credentials: "same-origin" });
      if (res.status === 401) {
        setUser(null);
        return;
      }
      if (res.status === 403) {
        const p = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        setForbidden(p?.error || "Staff role required.");
        return;
      }
      if (!res.ok) {
        const p = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        setError(p?.error || "Failed to load blacklist.");
        return;
      }
      const json = (await res.json()) as { items: BlacklistRow[] };
      setItems(json.items);
    } catch {
      setError("Network error while loading blacklist.");
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (user) void loadList();
  }, [user, loadList]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch("/api/staff/blacklist", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: userId.trim() || null,
          characterName: characterName.trim() || null,
          reason: reason.trim(),
          expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
        }),
      });
      if (!res.ok) {
        const p = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        setError(p?.error || "Failed to add blacklist entry.");
        return;
      }
      setUserId("");
      setCharacterName("");
      setReason("");
      setExpiresAt("");
      setSuccess("Added to blacklist.");
      await loadList();
    } catch {
      setError("Network error while saving entry.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id: string) => {
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch(`/api/staff/blacklist/${id}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (!res.ok) {
        const p = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        setError(p?.error || "Failed to remove entry.");
        return;
      }
      setSuccess("Removed from blacklist.");
      await loadList();
    } catch {
      setError("Network error while removing entry.");
    }
  };

  if (!user) {
    return (
      <section className="dossier-card mx-auto max-w-lg p-8 text-center">
        <h1 className="text-xl font-semibold text-[#f3f4f6]">Staff Sign In Required</h1>
        <a
          href="/api/auth/login?next=/staff/blacklist"
          className="mt-5 inline-flex items-center gap-2 rounded-lg border border-[#343b4a] bg-[#f3f4f6] px-5 py-2.5 text-sm font-semibold text-[#0a0b0e]"
        >
          <DiscordMark className="h-4 w-4" />
          <span>Sign in as Staff</span>
        </a>
      </section>
    );
  }

  if (forbidden) {
    return (
      <section className="dossier-card mx-auto max-w-lg p-8 text-center">
        <ShieldAlert className="mx-auto h-8 w-8 text-[#d94f56]" />
        <h1 className="mt-3 text-lg font-semibold text-[#f3f4f6]">Access Restricted</h1>
        <p className="mt-2 text-sm text-[#9aa3b2]">{forbidden}</p>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      <header>
        <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[#697282]">
          Administration · Access Control
        </p>
        <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-[#f3f4f6] sm:text-3xl">
          Application Blacklist
        </h1>
        <StaffTabs active="blacklist" />
      </header>

      {success ? (
        <div className="flex items-center gap-2 rounded-lg border border-[#34a874]/35 bg-[#34a874]/10 px-4 py-3 text-xs text-[#7fd1aa]">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          <span>{success}</span>
        </div>
      ) : null}

      {error ? (
        <div className="flex items-center gap-2 rounded-lg border border-[#d94f56]/35 bg-[#d94f56]/10 px-4 py-3 text-xs text-[#e6787d]">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      <form onSubmit={handleAdd} className="dossier-card grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label className="mb-1 block text-xs font-medium text-[#9aa3b2]">Discord User ID</label>
          <input
            type="text"
            value={userId}
            onChange={(e) => setUserId(e.target.value)}
            placeholder="123456789012345678"
            className="dossier-input font-mono text-xs"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-[#9aa3b2]">Character Name</label>
          <input
            type="text"
            value={characterName}
            onChange={(e) => setCharacterName(e.target.value)}
            placeholder="Optional IC name"
            className="dossier-input text-xs"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-[#9aa3b2]">Expires (optional)</label>
          <input
            type="date"
            value={expiresAt}
            onChange={(e) => setExpiresAt(e.target.value)}
            className="dossier-input font-mono text-xs"
          />
        </div>
        <div className="sm:col-span-2 lg:col-span-4 flex flex-col gap-3 sm:flex-row">
          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            required
            maxLength={500}
            placeholder="Reason for blacklisting (shown to applicant if blocked)…"
            className="dossier-input flex-1 text-xs"
          />
          <button
            type="submit"
            disabled={submitting || (!userId.trim() && !characterName.trim()) || !reason.trim()}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg border border-[#d94f56] bg-[#d94f56] px-4 py-2 text-xs font-semibold text-white hover:bg-[#e15c63] disabled:opacity-45"
          >
            {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Ban className="h-3.5 w-3.5" />}
            <span>Add Entry</span>
          </button>
        </div>
      </form>

      <section className="dossier-card p-5">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-[#9aa3b2]">
            <Loader2 className="h-4 w-4 animate-spin text-[#d99a2b]" />
            <span>Loading blacklist…</span>
          </div>
        ) : items.length === 0 ? (
          <p className="py-10 text-center text-sm text-[#9aa3b2]">No blacklisted users or character names.</p>
        ) : (
          <div className="space-y-2.5">
            {items.map((entry) => (
              <div
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#232732] bg-[#171a21]/60 px-4 py-3"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    {entry.user_id ? (
                      <span className="rounded border border-[#343b4a] bg-[#111318] px-2 py-0.5 font-mono text-[11px] text-[#f3f4f6]">
                        {entry.user_id}
                      </span>
                    ) : null}
                    {entry.character_name ? (
                      <span className="text-sm font-medium text-[#f3f4f6]">{entry.character_name}</span>
                    ) : null}
                    {entry.expires_at ? (
                      <span className="font-mono text-[10px] text-[#e7b455]">
                        Expires <TimestampText iso={entry.expires_at} mode="datetime" />
                      </span>
                    ) : (
                      <span className="font-mono text-[10px] text-[#e6787d]">Permanent</span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-[#9aa3b2]">{entry.reason}</p>
                  <p className="mt-0.5 font-mono text-[10px] text-[#697282]">
                    Added by @{entry.added_by_username} · <TimestampText iso={entry.created_at} mode="relative" />
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => void handleDelete(entry.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#232732] bg-[#111318] px-3 py-1.5 text-xs text-[#9aa3b2] hover:border-[#d94f56]/50 hover:text-[#e6787d]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Remove</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
