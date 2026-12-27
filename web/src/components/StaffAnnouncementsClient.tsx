"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Loader2, Megaphone, Pin, PinOff, Trash2 } from "lucide-react";
import type {
  AnnouncementKind,
  AnnouncementRow,
  AnnouncementsListResponse,
  ApiErrorResponse,
  SessionUser,
} from "@/lib/types";
import { InlineAlert } from "./InlineAlert";
import { SkeletonList } from "./SkeletonList";
import { StaffAuthGate } from "./StaffAuthGate";
import { StaffTabs } from "./StaffTabs";
import { TimestampText } from "./TimestampText";
import { useToast } from "./ToastProvider";

const KINDS: readonly AnnouncementKind[] = ["NOTICE", "PROMOTION", "RULE_UPDATE", "OPS"];

const KIND_META: Record<AnnouncementKind, { label: string; className: string }> = {
  NOTICE: {
    label: "Notice",
    className: "border-[#343b4a] bg-[#171a21] text-[#c9d1df]",
  },
  PROMOTION: {
    label: "Promotion",
    className: "border-[#34a874]/35 bg-[#34a874]/10 text-[#7fd1aa]",
  },
  RULE_UPDATE: {
    label: "Rule Update",
    className: "border-[#d99a2b]/35 bg-[#d99a2b]/10 text-[#e7b455]",
  },
  OPS: {
    label: "Operations",
    className: "border-[#b43b40]/50 bg-[#b43b40]/15 text-[#f0a5a8]",
  },
};

export function StaffAnnouncementsClient({ initialUser }: { initialUser: SessionUser | null }) {
  const { showToast } = useToast();
  const [user, setUser] = useState<SessionUser | null>(initialUser);
  const [items, setItems] = useState<AnnouncementRow[]>([]);
  const [loading, setLoading] = useState(Boolean(initialUser));
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState<string | null>(null);

  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<AnnouncementKind>("NOTICE");
  const [body, setBody] = useState("");
  const [pinned, setPinned] = useState(false);
  const [postToDiscord, setPostToDiscord] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [busyById, setBusyById] = useState<Record<string, boolean>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    setForbidden(null);
    try {
      const res = await fetch("/api/staff/announcements", {
        cache: "no-store",
        credentials: "same-origin",
      });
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
        setError(p?.error || "Failed to load announcements.");
        return;
      }
      const json = (await res.json()) as AnnouncementsListResponse;
      setItems(json.items);
    } catch {
      setError("Network error while loading announcements.");
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (user) void loadList();
  }, [user, loadList]);

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedTitle = title.trim();
    const cleanedBody = body.trim();
    if (!cleanedTitle || !cleanedBody) {
      setError("Title and message body are required.");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/staff/announcements", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: cleanedTitle,
          kind,
          body: cleanedBody,
          pinned,
          postToDiscord,
        }),
      });
      if (res.status === 401) {
        setUser(null);
        return;
      }
      if (!res.ok) {
        const p = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        const msg = p?.error || "Failed to publish announcement.";
        setError(msg);
        showToast(msg, "error");
        return;
      }
      setTitle("");
      setBody("");
      setPinned(false);
      setPostToDiscord(false);
      showToast(
        postToDiscord
          ? "Announcement published and queued for Discord!"
          : "Announcement published to portal.",
        "success",
      );
      await loadList();
    } catch {
      const msg = "Network error while publishing announcement.";
      setError(msg);
      showToast(msg, "error");
    } finally {
      setSubmitting(false);
    }
  };

  const handleTogglePin = async (item: AnnouncementRow) => {
    setBusyById((prev) => ({ ...prev, [item.id]: true }));
    try {
      const res = await fetch(`/api/staff/announcements/${encodeURIComponent(item.id)}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pinned: !item.pinned }),
      });
      if (!res.ok) {
        const p = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        showToast(p?.error || "Failed to update pin status.", "error");
        return;
      }
      showToast(!item.pinned ? "Announcement pinned." : "Announcement unpinned.", "success");
      await loadList();
    } catch {
      showToast("Network error while updating announcement.", "error");
    } finally {
      setBusyById((prev) => ({ ...prev, [item.id]: false }));
    }
  };

  const handleDelete = async (id: string) => {
    setBusyById((prev) => ({ ...prev, [id]: true }));
    try {
      const res = await fetch(`/api/staff/announcements/${encodeURIComponent(id)}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (!res.ok) {
        const p = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        showToast(p?.error || "Failed to delete announcement.", "error");
        return;
      }
      setConfirmDeleteId(null);
      setItems((prev) => prev.filter((item) => item.id !== id));
      showToast("Announcement deleted.", "success");
    } catch {
      showToast("Network error while deleting announcement.", "error");
    } finally {
      setBusyById((prev) => ({ ...prev, [id]: false }));
    }
  };

  if (!user) {
    return <StaffAuthGate mode="signin" nextPath="/staff/announcements" />;
  }
  if (forbidden) {
    return <StaffAuthGate mode="forbidden" nextPath="/staff/announcements" message={forbidden} />;
  }

  return (
    <div className="space-y-6">
      <header className="space-y-3">
        <div>
          <p className="font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[#858e9e]">
            Administration · Broadcasts
          </p>
          <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-[#f3f4f6] sm:text-3xl">
            Announcements &amp; News
          </h1>
        </div>
        <StaffTabs active="news" />
      </header>

      {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}

      <form onSubmit={handlePublish} className="dossier-card space-y-4 p-5 sm:p-6">
        <div className="flex items-center gap-2 border-b border-[#232732] pb-3">
          <Megaphone className="h-4 w-4 text-[#d99a2b]" aria-hidden="true" />
          <h2 className="text-base font-semibold text-[#f3f4f6]">Publish Announcement</h2>
        </div>

        <div className="grid gap-4 sm:grid-cols-[1fr_180px]">
          <div>
            <div className="mb-1 flex items-center justify-between">
              <label htmlFor="ann-title" className="text-xs font-medium text-[#9aa3b2]">
                Title
              </label>
              <span className="font-mono text-[11px] text-[#858e9e]">{title.trim().length} / 120</span>
            </div>
            <input
              id="ann-title"
              type="text"
              maxLength={120}
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Brief headline…"
              className="dossier-input min-h-[44px] sm:min-h-0"
            />
          </div>

          <div>
            <label htmlFor="ann-kind" className="mb-1 block text-xs font-medium text-[#9aa3b2]">
              Category
            </label>
            <select
              id="ann-kind"
              value={kind}
              onChange={(e) => setKind(e.target.value as AnnouncementKind)}
              className="dossier-input min-h-[44px] sm:min-h-0"
            >
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {KIND_META[k].label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between">
            <label htmlFor="ann-body" className="text-xs font-medium text-[#9aa3b2]">
              Message
            </label>
            <span className="font-mono text-[11px] text-[#858e9e]">{body.trim().length} / 2000</span>
          </div>
          <textarea
            id="ann-body"
            rows={4}
            maxLength={2000}
            required
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Write the announcement shown on the homepage (and optionally posted to Discord)…"
            className="dossier-input resize-y"
          />
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-4">
              <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-2 text-xs text-[#c9d1df]">
                <input
                  type="checkbox"
                  checked={pinned}
                  onChange={(e) => setPinned(e.target.checked)}
                  className="h-4 w-4 accent-[#d99a2b]"
                />
                <span>Pin to top</span>
              </label>
              <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-2 text-xs text-[#c9d1df]">
                <input
                  type="checkbox"
                  checked={postToDiscord}
                  onChange={(e) => setPostToDiscord(e.target.checked)}
                  className="h-4 w-4 accent-[#d99a2b]"
                />
                <span>Post to Discord</span>
              </label>
            </div>
            <p className="text-[11px] text-[#858e9e]">
              Discord posting uses the Announcement Channel ID configured in{" "}
              <Link href="/staff/settings" className="text-[#e7b455] hover:underline">
                Staff Settings
              </Link>
              .
            </p>
          </div>

          <button
            type="submit"
            disabled={submitting || !title.trim() || !body.trim()}
            className="dossier-btn-primary min-h-[44px] px-5 text-xs sm:min-h-[38px]"
          >
            {submitting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Megaphone className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>Publish Announcement</span>
          </button>
        </div>
      </form>

      {loading ? (
        <SkeletonList rows={4} />
      ) : items.length === 0 ? (
        <section className="dossier-card py-12 text-center text-sm text-[#9aa3b2]">
          No announcements published yet.
        </section>
      ) : (
        <section className="space-y-3">
          {items.map((item) => {
            const meta = KIND_META[item.kind] ?? KIND_META.NOTICE;
            const isBusy = Boolean(busyById[item.id]);
            const confirmingDelete = confirmDeleteId === item.id;

            return (
              <article key={item.id} className="dossier-card space-y-3 p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      {item.pinned ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#d99a2b]/40 bg-[#d99a2b]/12 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#e7b455]">
                          <Pin className="h-3 w-3" aria-hidden="true" />
                          <span>Pinned</span>
                        </span>
                      ) : null}
                      <span
                        className={`inline-flex rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium ${meta.className}`}
                      >
                        {meta.label}
                      </span>
                      {item.discord_posted ? (
                        <span className="rounded-full border border-[#34a874]/35 bg-[#34a874]/10 px-2 py-0.5 font-mono text-[10px] text-[#7fd1aa]">
                          Discord Posted
                        </span>
                      ) : null}
                    </div>
                    <h3 className="text-base font-semibold text-[#f3f4f6]">{item.title}</h3>
                    <p className="font-mono text-[11px] text-[#858e9e]">
                      By @{item.created_by_username} ·{" "}
                      <TimestampText iso={item.created_at} mode="relative" />
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleTogglePin(item)}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#232732] bg-[#171a21] px-3 text-xs font-medium text-[#c9d1df] hover:border-[#343b4a] hover:text-[#f3f4f6] disabled:opacity-45 sm:min-h-[32px]"
                    >
                      {item.pinned ? (
                        <PinOff className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Pin className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>{item.pinned ? "Unpin" : "Pin"}</span>
                    </button>

                    {confirmingDelete ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setConfirmDeleteId(null)}
                          className="inline-flex min-h-[38px] items-center rounded-lg border border-[#232732] bg-[#171a21] px-2.5 text-xs text-[#9aa3b2] hover:text-[#f3f4f6] sm:min-h-[32px]"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDelete(item.id)}
                          className="dossier-btn-danger min-h-[38px] px-3 text-xs sm:min-h-[32px]"
                        >
                          {isBusy ? (
                            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                          ) : null}
                          <span>Confirm</span>
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setConfirmDeleteId(item.id)}
                        aria-label={`Delete ${item.title}`}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#232732] bg-[#171a21] px-3 text-xs font-medium text-[#9aa3b2] hover:border-[#b43b40]/50 hover:text-[#e6787d] disabled:opacity-45 sm:min-h-[32px]"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Delete</span>
                      </button>
                    )}
                  </div>
                </div>

                <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-[#c9d1df]">
                  {item.body}
                </p>
              </article>
            );
          })}
        </section>
      )}
    </div>
  );
}
