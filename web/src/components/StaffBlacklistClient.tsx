"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, Search, Trash2, X } from "lucide-react";
import type { ApiErrorResponse, BlacklistRow, SessionUser } from "@/lib/types";
import { CopyIdButton } from "./CopyIdButton";
import { InlineAlert } from "./InlineAlert";
import { SkeletonList } from "./SkeletonList";
import { StaffAuthGate } from "./StaffAuthGate";
import { StaffTabs } from "./StaffTabs";
import { TimestampText } from "./TimestampText";
import { useToast } from "./ToastProvider";

export function StaffBlacklistClient({ initialUser }: { initialUser: SessionUser | null }) {
  const { showToast } = useToast();
  const [user, setUser] = useState<SessionUser | null>(initialUser);
  const [items, setItems] = useState<BlacklistRow[]>([]);
  const [loading, setLoading] = useState(Boolean(initialUser));
  const [forbidden, setForbidden] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [userId, setUserId] = useState("");
  const [characterName, setCharacterName] = useState("");
  const [reason, setReason] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const [search, setSearch] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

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
    try {
      const res = await fetch("/api/staff/blacklist", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: userId.trim() || null,
          characterName: characterName.trim() || null,
          reason: reason.trim(),
          // Match MemberDisciplineModal end-of-day UTC expiry consistency.
          expiresAt: expiresAt ? `${expiresAt}T23:59:59.000Z` : null,
        }),
      });
      if (!res.ok) {
        const p = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        const msg = p?.error || "Failed to add blacklist entry.";
        setError(msg);
        showToast(msg, "error");
        return;
      }
      setUserId("");
      setCharacterName("");
      setReason("");
      setExpiresAt("");
      showToast("Added entry to blacklist.", "success");
      await loadList();
    } catch {
      const msg = "Network error while saving entry.";
      setError(msg);
      showToast(msg, "error");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (deletingId) return;
    setDeletingId(id);
    setError(null);
    try {
      const res = await fetch(`/api/staff/blacklist/${encodeURIComponent(id)}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (!res.ok) {
        const p = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        const msg = p?.error || "Failed to remove entry.";
        setError(msg);
        showToast(msg, "error");
        return;
      }
      setItems((prev) => prev.filter((item) => item.id !== id));
      setConfirmDeleteId(null);
      showToast("Removed entry from blacklist.", "success");
    } catch {
      const msg = "Network error while removing entry.";
      setError(msg);
      showToast(msg, "error");
    } finally {
      setDeletingId(null);
    }
  };

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (entry) =>
        (entry.user_id ?? "").toLowerCase().includes(q) ||
        (entry.character_name ?? "").toLowerCase().includes(q) ||
        entry.reason.toLowerCase().includes(q) ||
        entry.added_by_username.toLowerCase().includes(q),
    );
  }, [items, search]);

  if (!user) {
    return <StaffAuthGate mode="signin" nextPath="/staff/blacklist" />;
  }

  if (forbidden) {
    return <StaffAuthGate mode="forbidden" nextPath="/staff/blacklist" message={forbidden} />;
  }

  const nowMs = Date.now();

  return (
    <div className="space-y-6">
      <header className="space-y-3">
        <h1 className="font-display text-3xl font-bold tracking-[0.02em] text-[#ece8df] sm:text-4xl">
          Blacklist
        </h1>
        <StaffTabs active="blacklist" />
      </header>

      {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}

      <form onSubmit={handleAdd} className="dossier-card grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <label htmlFor="bl-user-id" className="mb-1 block text-xs font-medium text-[#b4afa3]">
            Discord User ID
          </label>
          <input
            id="bl-user-id"
            type="text"
            value={userId}
            onChange={(e) => setUserId(e.target.value)}
            placeholder="123456789012345678"
            className="dossier-input min-h-[44px] font-mono text-base sm:min-h-0 sm:text-xs"
          />
        </div>
        <div>
          <label htmlFor="bl-character-name" className="mb-1 block text-xs font-medium text-[#b4afa3]">
            Character Name
          </label>
          <input
            id="bl-character-name"
            type="text"
            value={characterName}
            onChange={(e) => setCharacterName(e.target.value)}
            placeholder="Optional IC name"
            className="dossier-input min-h-[44px] text-base sm:min-h-0 sm:text-xs"
          />
        </div>
        <div>
          <label htmlFor="bl-expires-at" className="mb-1 block text-xs font-medium text-[#b4afa3]">
            Expires (optional, end of day UTC)
          </label>
          <input
            id="bl-expires-at"
            type="date"
            value={expiresAt}
            onChange={(e) => setExpiresAt(e.target.value)}
            className="dossier-input min-h-[44px] font-mono text-base sm:min-h-0 sm:text-xs"
          />
        </div>
        <div className="flex flex-col gap-3 sm:col-span-2 sm:flex-row sm:items-end lg:col-span-3">
          <div className="flex-1">
            <label htmlFor="bl-reason" className="mb-1 block text-xs font-medium text-[#b4afa3]">
              Reason <span className="text-[#d46a6a]">*</span>
            </label>
            <input
              id="bl-reason"
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              required
              maxLength={500}
              placeholder="Reason for blacklisting (shown to applicant if blocked)…"
              className="dossier-input min-h-[44px] text-base sm:min-h-0 sm:text-xs"
            />
          </div>
          <button
            type="submit"
            disabled={submitting || (!userId.trim() && !characterName.trim()) || !reason.trim()}
            className="dossier-btn-danger min-h-[44px] shrink-0 px-4 py-2 text-xs sm:min-h-[36px]"
          >
            {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
            <span>Add Entry</span>
          </button>
        </div>
      </form>

      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#2c2b28] pb-3">
          <div className="relative w-full sm:max-w-xs">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8f8a7f]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search blacklist entries"
              placeholder="Search ID, character, reason…"
              className="dossier-input min-h-[44px] pl-9 pr-9 text-base sm:min-h-0 sm:text-xs"
            />
            {search ? (
              <button
                type="button"
                onClick={() => setSearch("")}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-[2px] p-1 text-[#8f8a7f] hover:text-[#ece8df]"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>
          <span className="font-mono text-xs text-[#8f8a7f]">
            {filteredItems.length} / {items.length} entries
          </span>
        </div>

        {loading ? (
          <SkeletonList rows={4} />
        ) : filteredItems.length === 0 ? (
          <div className="dossier-card px-6 py-12 text-center">
            <p className="text-sm text-[#8f8a7f]">
              {search ? "No blacklist entries match your search." : "No blacklisted users or character names."}
            </p>
            {search ? (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="dossier-btn-primary mt-4 min-h-[40px] px-3.5 py-1.5 text-xs sm:min-h-0"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Clear Search</span>
              </button>
            ) : null}
          </div>
        ) : (
          <div className="dossier-card divide-y divide-[#2c2b28]">
            {filteredItems.map((entry) => {
              const expired = entry.expires_at ? Date.parse(entry.expires_at) <= nowMs : false;
              const isConfirming = confirmDeleteId === entry.id;
              const isDeleting = deletingId === entry.id;
              return (
                <div
                  key={entry.id}
                  className={`flex flex-col gap-3 px-5 py-4 transition-colors hover:bg-[#1e1e1b] sm:flex-row sm:items-center sm:justify-between ${
                    expired ? "opacity-60" : ""
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2.5">
                      {entry.user_id ? (
                        <CopyIdButton value={entry.user_id} label="Discord User ID" />
                      ) : null}
                      {entry.character_name ? (
                        <span className="text-sm font-medium text-[#ece8df]">{entry.character_name}</span>
                      ) : null}
                      {expired ? (
                        <span className="text-[11px] font-medium uppercase tracking-wide text-[#8f8a7f]">
                          Expired
                        </span>
                      ) : entry.expires_at ? (
                        <span className="font-mono text-[11px] text-[#d1b470]">
                          Expires <TimestampText iso={entry.expires_at} mode="datetime" />
                        </span>
                      ) : (
                        <span className="text-[11px] font-medium uppercase tracking-wide text-[#d46a6a]">
                          Permanent
                        </span>
                      )}
                    </div>
                    <p className="mt-1 break-words text-xs text-[#b4afa3]">{entry.reason}</p>
                    <p className="mt-0.5 font-mono text-[11px] text-[#8f8a7f]">
                      Added by @{entry.added_by_username} · <TimestampText iso={entry.created_at} mode="relative" />
                    </p>
                  </div>

                  {isConfirming ? (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={isDeleting}
                        onClick={() => void handleDelete(entry.id)}
                        className="dossier-btn-danger min-h-[44px] px-3 py-1.5 text-xs sm:min-h-[32px]"
                      >
                        {isDeleting ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
                        <span>Confirm Remove</span>
                      </button>
                      <button
                        type="button"
                        disabled={isDeleting}
                        onClick={() => setConfirmDeleteId(null)}
                        className="min-h-[44px] rounded-[2px] border border-[#2c2b28] bg-transparent px-3 py-1.5 text-xs text-[#b4afa3] hover:border-[#45433e] hover:text-[#ece8df] sm:min-h-[32px]"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={deletingId !== null}
                      onClick={() => setConfirmDeleteId(entry.id)}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[2px] border border-[#2c2b28] bg-transparent px-3 py-1.5 text-xs text-[#b4afa3] transition-colors hover:border-[#9e3535] hover:text-[#d46a6a] disabled:opacity-45 sm:min-h-[32px]"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Remove</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
