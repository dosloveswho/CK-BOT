"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Loader2, Trash2 } from "lucide-react";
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
    className: "text-[#b4afa3]",
  },
  PROMOTION: {
    label: "Promotion",
    className: "text-[#a8b482]",
  },
  RULE_UPDATE: {
    label: "Rule Update",
    className: "text-[#d1b470]",
  },
  OPS: {
    label: "Operations",
    className: "text-[#d46a6a]",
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
        <h1 className="font-display text-3xl font-bold tracking-[0.02em] text-[#ece8df] sm:text-4xl">
          Announcements
        </h1>
        <StaffTabs active="news" />
      </header>

      {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}

      <form onSubmit={handlePublish} className="dossier-card space-y-4 p-5 sm:p-6">
        <div className="border-b border-[#2c2b28] pb-3">
          <h2 className="font-display text-xl font-semibold text-[#ece8df]">
            Publish Announcement
          </h2>
        </div>

        <div className="grid gap-4 sm:grid-cols-[1fr_180px]">
          <div>
            <div className="mb-1 flex items-center justify-between">
              <label htmlFor="ann-title" className="text-xs font-medium text-[#b4afa3]">
                Title
              </label>
              <span className="font-mono text-[11px] text-[#8f8a7f]">{title.trim().length} / 120</span>
            </div>
            <input
              id="ann-title"
              type="text"
              maxLength={120}
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Brief headline…"
              className="dossier-input min-h-[44px] text-base sm:min-h-0 sm:text-sm"
            />
          </div>

          <div>
            <label htmlFor="ann-kind" className="mb-1 block text-xs font-medium text-[#b4afa3]">
              Category
            </label>
            <select
              id="ann-kind"
              value={kind}
              onChange={(e) => setKind(e.target.value as AnnouncementKind)}
              className="dossier-input min-h-[44px] text-base sm:min-h-0 sm:text-sm"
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
            <label htmlFor="ann-body" className="text-xs font-medium text-[#b4afa3]">
              Message
            </label>
            <span className="font-mono text-[11px] text-[#8f8a7f]">{body.trim().length} / 2000</span>
          </div>
          <textarea
            id="ann-body"
            rows={4}
            maxLength={2000}
            required
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Write the announcement shown on the homepage (and optionally posted to Discord)…"
            className="dossier-input resize-y text-base sm:text-sm"
          />
        </div>

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-5">
              <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 text-xs text-[#b4afa3] sm:min-h-[32px]">
                <input
                  type="checkbox"
                  checked={pinned}
                  onChange={(e) => setPinned(e.target.checked)}
                  className="h-4 w-4 accent-[#c4a35a]"
                />
                <span>Pin to top</span>
              </label>
              <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 text-xs text-[#b4afa3] sm:min-h-[32px]">
                <input
                  type="checkbox"
                  checked={postToDiscord}
                  onChange={(e) => setPostToDiscord(e.target.checked)}
                  className="h-4 w-4 accent-[#c4a35a]"
                />
                <span>Post to Discord</span>
              </label>
            </div>
            <p className="text-[11px] text-[#8f8a7f]">
              Discord posting uses the Announcement Channel ID configured in{" "}
              <Link href="/staff/settings" className="text-[#d1b470] hover:underline">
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
            ) : null}
            <span>Publish Announcement</span>
          </button>
        </div>
      </form>

      {loading ? (
        <SkeletonList rows={4} />
      ) : items.length === 0 ? (
        <section className="dossier-card py-12 text-center text-sm text-[#8f8a7f]">
          No announcements published yet.
        </section>
      ) : (
        <section className="dossier-card divide-y divide-[#2c2b28]">
          {items.map((item) => {
            const meta = KIND_META[item.kind] ?? KIND_META.NOTICE;
            const isBusy = Boolean(busyById[item.id]);
            const confirmingDelete = confirmDeleteId === item.id;

            return (
              <article
                key={item.id}
                className="space-y-3 p-5 transition-colors hover:bg-[#1e1e1b]"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-3">
                      {item.pinned ? (
                        <span className="rounded-[2px] border border-[#c4a35a]/60 px-1.5 py-0.5 text-[11px] font-medium uppercase tracking-wide text-[#d1b470]">
                          Pinned
                        </span>
                      ) : null}
                      <span
                        className={`text-[11px] font-medium uppercase tracking-wide ${meta.className}`}
                      >
                        {meta.label}
                      </span>
                      {item.discord_posted ? (
                        <span className="text-[11px] font-medium uppercase tracking-wide text-[#a8b482]">
                          Discord Posted
                        </span>
                      ) : null}
                    </div>
                    <h3 className="text-base font-semibold text-[#ece8df]">{item.title}</h3>
                    <p className="font-mono text-[11px] text-[#8f8a7f]">
                      By @{item.created_by_username} ·{" "}
                      <TimestampText iso={item.created_at} mode="relative" />
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleTogglePin(item)}
                      className="inline-flex min-h-[40px] items-center rounded-[2px] border border-[#2c2b28] bg-transparent px-3 text-xs font-medium text-[#b4afa3] transition-colors hover:border-[#45433e] hover:text-[#ece8df] disabled:opacity-45 sm:min-h-[32px]"
                    >
                      <span>{item.pinned ? "Unpin" : "Pin"}</span>
                    </button>

                    {confirmingDelete ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setConfirmDeleteId(null)}
                          className="inline-flex min-h-[40px] items-center rounded-[2px] border border-[#2c2b28] bg-transparent px-2.5 text-xs text-[#b4afa3] hover:border-[#45433e] hover:text-[#ece8df] sm:min-h-[32px]"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDelete(item.id)}
                          className="dossier-btn-danger min-h-[40px] px-3 text-xs sm:min-h-[32px]"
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
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[2px] border border-[#2c2b28] bg-transparent px-3 text-xs font-medium text-[#b4afa3] transition-colors hover:border-[#9e3535] hover:text-[#d46a6a] disabled:opacity-45 sm:min-h-[32px]"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Delete</span>
                      </button>
                    )}
                  </div>
                </div>

                <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-[#b4afa3]">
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
