"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, Loader2, Save, ShieldAlert } from "lucide-react";
import type { ApiErrorResponse, PortalSettingsRow, SessionUser } from "@/lib/types";
import { DiscordMark } from "./DiscordMark";
import { StaffTabs } from "./StaffTabs";

export function StaffSettingsClient({ initialUser }: { initialUser: SessionUser | null }) {
  const [user, setUser] = useState<SessionUser | null>(initialUser);
  const [form, setForm] = useState<PortalSettingsRow | null>(null);
  const [loading, setLoading] = useState(Boolean(initialUser));
  const [saving, setSaving] = useState(false);
  const [forbidden, setForbidden] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const loadSettings = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    setForbidden(null);
    try {
      const res = await fetch("/api/staff/settings", { cache: "no-store", credentials: "same-origin" });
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
        setError(p?.error || "Failed to load settings.");
        return;
      }
      const json = (await res.json()) as { settings: PortalSettingsRow };
      setForm(json.settings);
    } catch {
      setError("Network error while loading settings.");
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (user) void loadSettings();
  }, [user, loadSettings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch("/api/staff/settings", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recruitment_open: form.recruitment_open,
          recruitment_closed_message: form.recruitment_closed_message,
          reject_cooldown_days: Number(form.reject_cooldown_days) || 0,
          ck_cooldown_days: Number(form.ck_cooldown_days) || 0,
          public_roster_enabled: form.public_roster_enabled,
          banner_url: form.banner_url || null,
          tagline: form.tagline || null,
          faq_text: form.faq_text || null,
          rules_version: form.rules_version,
          rules_body: form.rules_body,
        }),
      });
      if (!res.ok) {
        const p = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        setError(p?.error || "Failed to save settings.");
        return;
      }
      const json = (await res.json()) as { settings: PortalSettingsRow };
      setForm(json.settings);
      setSuccess("Settings saved live! Changes take effect immediately.");
    } catch {
      setError("Network error while saving settings.");
    } finally {
      setSaving(false);
    }
  };

  if (!user) {
    return (
      <section className="dossier-card mx-auto max-w-lg p-8 text-center">
        <h1 className="text-xl font-semibold text-[#f3f4f6]">Staff Sign In Required</h1>
        <a
          href="/api/auth/login?next=/staff/settings"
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
          Administration · Portal Controls
        </p>
        <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-[#f3f4f6] sm:text-3xl">
          Portal Settings &amp; Rules
        </h1>
        <StaffTabs active="settings" />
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

      {loading || !form ? (
        <div className="dossier-card flex items-center justify-center gap-2 py-12 text-sm text-[#9aa3b2]">
          <Loader2 className="h-4 w-4 animate-spin text-[#d99a2b]" />
          <span>Loading settings…</span>
        </div>
      ) : (
        <form onSubmit={handleSave} className="space-y-5">
          {/* Recruitment Toggle */}
          <section className="dossier-card space-y-4 p-6">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-[#f3f4f6]">Recruitment Status</h2>
                <p className="text-xs text-[#9aa3b2]">
                  Pause or reopen new applications on `/apply` immediately without redeploying.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={form.recruitment_open}
                onClick={() => setForm({ ...form, recruitment_open: !form.recruitment_open })}
                className={`rounded-full border px-4 py-1.5 font-mono text-xs font-semibold transition-colors ${
                  form.recruitment_open
                    ? "border-[#34a874] bg-[#34a874]/15 text-[#7fd1aa]"
                    : "border-[#d94f56] bg-[#d94f56]/15 text-[#e6787d]"
                }`}
              >
                {form.recruitment_open ? "OPEN" : "CLOSED"}
              </button>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[#9aa3b2]">
                Closed Message
              </label>
              <textarea
                rows={2}
                value={form.recruitment_closed_message}
                onChange={(e) => setForm({ ...form, recruitment_closed_message: e.target.value })}
                maxLength={500}
                className="dossier-input text-xs"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-[#9aa3b2]">
                  Reapply Cooldown after Rejection (days, 0 = none)
                </label>
                <input
                  type="number"
                  min={0}
                  max={365}
                  value={form.reject_cooldown_days}
                  onChange={(e) =>
                    setForm({ ...form, reject_cooldown_days: Math.max(0, Math.min(365, Number(e.target.value) || 0)) })
                  }
                  className="dossier-input font-mono text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#9aa3b2]">
                  Reapply Cooldown after CK (days, 0 = none)
                </label>
                <input
                  type="number"
                  min={0}
                  max={365}
                  value={form.ck_cooldown_days}
                  onChange={(e) =>
                    setForm({ ...form, ck_cooldown_days: Math.max(0, Math.min(365, Number(e.target.value) || 0)) })
                  }
                  className="dossier-input font-mono text-xs"
                />
              </div>
            </div>
          </section>

          {/* Roster & Branding */}
          <section className="dossier-card space-y-4 p-6">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-[#f3f4f6]">Public Roster &amp; Branding</h2>
                <p className="text-xs text-[#9aa3b2]">
                  Allow members to view `/roster` and customize the landing page header.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={form.public_roster_enabled}
                onClick={() => setForm({ ...form, public_roster_enabled: !form.public_roster_enabled })}
                className={`rounded-full border px-4 py-1.5 font-mono text-xs font-semibold transition-colors ${
                  form.public_roster_enabled
                    ? "border-[#34a874] bg-[#34a874]/15 text-[#7fd1aa]"
                    : "border-[#343b4a] bg-[#171a21] text-[#9aa3b2]"
                }`}
              >
                {form.public_roster_enabled ? "PUBLIC" : "PRIVATE"}
              </button>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-[#9aa3b2]">
                  Banner Image URL (optional https://)
                </label>
                <input
                  type="url"
                  value={form.banner_url ?? ""}
                  onChange={(e) => setForm({ ...form, banner_url: e.target.value || null })}
                  placeholder="https://example.com/banner.png"
                  className="dossier-input text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#9aa3b2]">
                  Landing Tagline (optional)
                </label>
                <input
                  type="text"
                  value={form.tagline ?? ""}
                  onChange={(e) => setForm({ ...form, tagline: e.target.value || null })}
                  maxLength={300}
                  placeholder="Short faction intro shown on homepage"
                  className="dossier-input text-xs"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[#9aa3b2]">
                Lore / FAQ (optional, shown on homepage)
              </label>
              <textarea
                rows={4}
                value={form.faq_text ?? ""}
                onChange={(e) => setForm({ ...form, faq_text: e.target.value || null })}
                maxLength={4000}
                placeholder="Share background lore, timezone, or common FAQ answers…"
                className="dossier-input text-xs"
              />
            </div>
          </section>

          {/* Rules & Acknowledgments */}
          <section className="dossier-card space-y-4 p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[#f3f4f6]">Faction Rules (`/rules`)</h2>
                <p className="text-xs text-[#9aa3b2]">
                  Bump the version (e.g., `v1.1`) whenever you want members to re-acknowledge.
                </p>
              </div>
              <input
                type="text"
                value={form.rules_version}
                onChange={(e) => setForm({ ...form, rules_version: e.target.value })}
                maxLength={32}
                aria-label="Rules version"
                className="dossier-input w-24 py-1.5 font-mono text-xs"
              />
            </div>
            <textarea
              rows={8}
              value={form.rules_body}
              onChange={(e) => setForm({ ...form, rules_body: e.target.value })}
              maxLength={12000}
              placeholder="Write your faction rules here…"
              className="dossier-input text-xs leading-relaxed"
            />
          </section>

          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-lg border border-[#d99a2b] bg-[#d99a2b] px-5 py-2.5 text-sm font-semibold text-[#0a0b0e] hover:bg-[#e5a83c] disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            <span>Save Settings</span>
          </button>
        </form>
      )}
    </div>
  );
}
