"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, Loader2, Plus, Save, ShieldAlert, Trash2 } from "lucide-react";
import type { ApiErrorResponse, DivisionConfig, PortalSettingsRow, SessionUser } from "@/lib/types";
import { DiscordMark } from "./DiscordMark";
import { StaffTabs } from "./StaffTabs";

function slugifyDivisionId(name: string, index: number): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return base || `div-${index + 1}`;
}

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
      const divisionsPayload: DivisionConfig[] = (form.divisions_json ?? []).map((d, idx) => ({
        id: d.id.trim() || slugifyDivisionId(d.name, idx),
        name: d.name.trim(),
        color: d.color.trim() || "#d99a2b",
        discordRoleId: d.discordRoleId?.trim() || null,
      }));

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
          divisions_json: divisionsPayload,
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

          {/* Divisions / Squads */}
          <section className="dossier-card space-y-4 p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[#f3f4f6]">Divisions / Squads</h2>
                <p className="text-xs text-[#9aa3b2]">
                  Create squads for your roster. Discord Role ID is optional (if set, the bot syncs it automatically).
                </p>
              </div>
              <button
                type="button"
                disabled={(form.divisions_json ?? []).length >= 25}
                onClick={() => {
                  const list = form.divisions_json ?? [];
                  const nextIdx = list.length + 1;
                  setForm({
                    ...form,
                    divisions_json: [
                      ...list,
                      {
                        id: `division-${nextIdx}-${Date.now().toString(36).slice(-4)}`,
                        name: "",
                        color: "#d99a2b",
                        discordRoleId: null,
                      },
                    ],
                  });
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#343b4a] bg-[#171a21] px-3 py-1.5 text-xs font-medium text-[#f3f4f6] hover:bg-[#1e222b] disabled:opacity-45"
              >
                <Plus className="h-3.5 w-3.5 text-[#d99a2b]" />
                <span>Add Division</span>
              </button>
            </div>

            {(form.divisions_json ?? []).length === 0 ? (
              <p className="rounded-lg border border-[#232732] bg-[#171a21]/40 py-5 text-center text-xs text-[#697282]">
                No divisions configured yet. Click &ldquo;Add Division&rdquo; to create your first squad.
              </p>
            ) : (
              <div className="space-y-2.5">
                {(form.divisions_json ?? []).map((div, idx) => (
                  <div
                    key={div.id || idx}
                    className="grid gap-2.5 rounded-lg border border-[#232732] bg-[#171a21]/50 p-3 sm:grid-cols-[1fr_auto_1fr_auto] sm:items-center"
                  >
                    <input
                      type="text"
                      value={div.name}
                      onChange={(e) => {
                        const next = [...(form.divisions_json ?? [])];
                        next[idx] = { ...div, name: e.target.value };
                        setForm({ ...form, divisions_json: next });
                      }}
                      maxLength={40}
                      placeholder="Division name (e.g. Ajang-Ajang)"
                      aria-label={`Division ${idx + 1} name`}
                      className="dossier-input py-1.5 text-xs"
                    />
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={/^#[0-9a-fA-F]{6}$/.test(div.color) ? div.color : "#d99a2b"}
                        onChange={(e) => {
                          const next = [...(form.divisions_json ?? [])];
                          next[idx] = { ...div, color: e.target.value };
                          setForm({ ...form, divisions_json: next });
                        }}
                        aria-label={`Division ${idx + 1} color`}
                        className="h-8 w-10 cursor-pointer rounded border border-[#232732] bg-[#111318] p-0.5"
                      />
                      <span className="font-mono text-[11px] text-[#9aa3b2]">{div.color}</span>
                    </div>
                    <input
                      type="text"
                      value={div.discordRoleId ?? ""}
                      onChange={(e) => {
                        const next = [...(form.divisions_json ?? [])];
                        next[idx] = { ...div, discordRoleId: e.target.value || null };
                        setForm({ ...form, divisions_json: next });
                      }}
                      placeholder="Discord Role ID (optional)"
                      aria-label={`Division ${idx + 1} Discord Role ID`}
                      className="dossier-input py-1.5 font-mono text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const next = (form.divisions_json ?? []).filter((_, i) => i !== idx);
                        setForm({ ...form, divisions_json: next });
                      }}
                      aria-label={`Remove division ${div.name || idx + 1}`}
                      className="inline-flex items-center justify-center rounded-lg border border-[#232732] p-2 text-[#697282] hover:border-[#d94f56]/40 hover:bg-[#d94f56]/10 hover:text-[#e6787d]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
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
