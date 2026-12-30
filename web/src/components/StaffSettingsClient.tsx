"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Loader2, Plus, Trash2 } from "lucide-react";
import type { ApiErrorResponse, DivisionConfig, PortalSettingsRow, SessionUser } from "@/lib/types";
import { InlineAlert } from "./InlineAlert";
import { SkeletonList } from "./SkeletonList";
import { StaffAuthGate } from "./StaffAuthGate";
import { StaffTabs } from "./StaffTabs";
import { useToast } from "./ToastProvider";

const SNOWFLAKE_RE = /^\d{17,20}$/;

function slugifyDivisionId(name: string, index: number): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return base || `div-${index + 1}`;
}

function serializeSettings(row: PortalSettingsRow | null): string {
  if (!row) return "";
  return JSON.stringify({
    recruitment_open: row.recruitment_open,
    recruitment_closed_message: row.recruitment_closed_message,
    reject_cooldown_days: Number(row.reject_cooldown_days) || 0,
    ck_cooldown_days: Number(row.ck_cooldown_days) || 0,
    public_roster_enabled: row.public_roster_enabled,
    banner_url: row.banner_url ?? "",
    tagline: row.tagline ?? "",
    faq_text: row.faq_text ?? "",
    rules_version: row.rules_version,
    rules_body: row.rules_body,
    announcement_channel_id: row.announcement_channel_id ?? "",
    divisions_json: (row.divisions_json ?? []).map((d) => ({
      id: d.id,
      name: d.name,
      color: d.color,
      discordRoleId: d.discordRoleId ?? "",
    })),
  });
}

export function StaffSettingsClient({ initialUser }: { initialUser: SessionUser | null }) {
  const { showToast } = useToast();
  const [user, setUser] = useState<SessionUser | null>(initialUser);
  const [form, setForm] = useState<PortalSettingsRow | null>(null);
  const [savedSnapshot, setSavedSnapshot] = useState<PortalSettingsRow | null>(null);
  const [loading, setLoading] = useState(Boolean(initialUser));
  const [saving, setSaving] = useState(false);
  const [forbidden, setForbidden] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDeleteIdx, setConfirmDeleteIdx] = useState<number | null>(null);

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
      setSavedSnapshot(json.settings);
    } catch {
      setError("Network error while loading settings.");
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (user) void loadSettings();
  }, [user, loadSettings]);

  const isDirty = useMemo(() => {
    if (!form || !savedSnapshot) return false;
    return serializeSettings(form) !== serializeSettings(savedSnapshot);
  }, [form, savedSnapshot]);

  // Warn before leaving page with unsaved settings changes.
  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [isDirty]);

  const divisionErrors = useMemo(() => {
    const map: Record<number, string> = {};
    const list = form?.divisions_json ?? [];
    const seen = new Map<string, number>();

    list.forEach((div, idx) => {
      const name = div.name.trim();
      const roleId = (div.discordRoleId ?? "").trim();
      const mirrorRoleId = (div.mirrorDiscordRoleId ?? "").trim();
      if (!name) {
        map[idx] = "Division name cannot be empty.";
        return;
      }
      const key = name.toLowerCase();
      if (seen.has(key)) {
        map[idx] = `Duplicate division name "${name}".`;
        return;
      }
      seen.set(key, idx);
      if (roleId && !SNOWFLAKE_RE.test(roleId)) {
        map[idx] = "Primary Role ID must be a 17–20 digit snowflake.";
        return;
      }
      if (mirrorRoleId && !SNOWFLAKE_RE.test(mirrorRoleId)) {
        map[idx] = "Secondary Role ID must be a 17–20 digit snowflake.";
      }
    });
    return map;
  }, [form?.divisions_json]);

  const hasDivisionErrors = Object.keys(divisionErrors).length > 0;
  const announcementChannelRaw = (form?.announcement_channel_id ?? "").trim();
  const announcementChannelError =
    announcementChannelRaw && !SNOWFLAKE_RE.test(announcementChannelRaw)
      ? "Announcement Channel ID must be a 17–20 digit Discord snowflake."
      : null;
  const hasValidationErrors = hasDivisionErrors || Boolean(announcementChannelError);

  const handleSave = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!form) return;
    if (hasValidationErrors) {
      const msg = announcementChannelError
        ? announcementChannelError
        : "Fix the highlighted division errors before saving.";
      setError(msg);
      showToast(msg, "error");
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const divisionsPayload: DivisionConfig[] = (form.divisions_json ?? []).map((d, idx) => ({
        id: d.id.trim() || slugifyDivisionId(d.name, idx),
        name: d.name.trim(),
        color: d.color.trim() || "#c4a35a",
        discordRoleId: d.discordRoleId?.trim() || null,
        mirrorDiscordRoleId: d.mirrorDiscordRoleId?.trim() || null,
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
          announcement_channel_id: announcementChannelRaw || null,
          divisions_json: divisionsPayload,
        }),
      });
      if (!res.ok) {
        const p = (await res.json().catch(() => null)) as ApiErrorResponse | null;
        const msg = p?.error || "Failed to save settings.";
        setError(msg);
        showToast(msg, "error");
        return;
      }
      const json = (await res.json()) as { settings: PortalSettingsRow };
      setForm(json.settings);
      setSavedSnapshot(json.settings);
      setConfirmDeleteIdx(null);
      showToast("Settings saved live! Changes take effect immediately.", "success");
    } catch {
      const msg = "Network error while saving settings.";
      setError(msg);
      showToast(msg, "error");
    } finally {
      setSaving(false);
    }
  };

  if (!user) {
    return <StaffAuthGate mode="signin" nextPath="/staff/settings" />;
  }

  if (forbidden) {
    return <StaffAuthGate mode="forbidden" nextPath="/staff/settings" message={forbidden} />;
  }

  return (
    <div className="space-y-6 pb-24">
      <header className="space-y-3">
        <h1 className="font-display text-3xl font-bold tracking-[0.02em] text-[#ece8df] sm:text-4xl">
          Settings
        </h1>
        <StaffTabs active="settings" />
      </header>

      {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}

      {loading || !form ? (
        <SkeletonList rows={6} />
      ) : (
        <form onSubmit={handleSave} className="divide-y divide-[#2c2b28]">
          {/* Recruitment Toggle */}
          <section className="space-y-4 pb-8 pt-1">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h2 className="font-display text-xl font-semibold text-[#ece8df]">
                  Recruitment Status
                </h2>
                <p className="mt-0.5 text-xs text-[#8f8a7f]">
                  Pause or reopen new applications on{" "}
                  <code className="dossier-code-chip">/apply</code> immediately without redeploying.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Toggle recruitment status open or closed"
                aria-checked={form.recruitment_open}
                onClick={() => setForm({ ...form, recruitment_open: !form.recruitment_open })}
                className={`min-h-[40px] shrink-0 rounded-[2px] border px-3.5 py-1.5 text-xs font-semibold uppercase tracking-wide transition-colors sm:min-h-[34px] ${
                  form.recruitment_open
                    ? "border-[#8d9968] bg-transparent text-[#a8b482] hover:bg-[#1e1e1b]"
                    : "border-[#9e3535] bg-transparent text-[#d46a6a] hover:bg-[#1e1e1b]"
                }`}
              >
                {form.recruitment_open ? "Open" : "Closed"}
              </button>
            </div>

            <div>
              <label
                htmlFor="settings-closed-message"
                className="mb-1 block text-xs font-medium text-[#b4afa3]"
              >
                Closed Message
              </label>
              <textarea
                id="settings-closed-message"
                rows={2}
                value={form.recruitment_closed_message}
                onChange={(e) => setForm({ ...form, recruitment_closed_message: e.target.value })}
                maxLength={500}
                className="dossier-input text-base sm:text-xs"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="settings-reject-cooldown"
                  className="mb-1 block text-xs font-medium text-[#b4afa3]"
                >
                  Reapply Cooldown after Rejection (days, 0 = none)
                </label>
                <input
                  id="settings-reject-cooldown"
                  type="number"
                  min={0}
                  max={365}
                  value={form.reject_cooldown_days}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      reject_cooldown_days: Math.max(0, Math.min(365, Number(e.target.value) || 0)),
                    })
                  }
                  className="dossier-input min-h-[44px] font-mono text-base sm:min-h-0 sm:text-xs"
                />
              </div>
              <div>
                <label
                  htmlFor="settings-ck-cooldown"
                  className="mb-1 block text-xs font-medium text-[#b4afa3]"
                >
                  Reapply Cooldown after CK (days, 0 = none)
                </label>
                <input
                  id="settings-ck-cooldown"
                  type="number"
                  min={0}
                  max={365}
                  value={form.ck_cooldown_days}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      ck_cooldown_days: Math.max(0, Math.min(365, Number(e.target.value) || 0)),
                    })
                  }
                  className="dossier-input min-h-[44px] font-mono text-base sm:min-h-0 sm:text-xs"
                />
              </div>
            </div>
          </section>

          {/* Roster & Branding */}
          <section className="space-y-4 py-8">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h2 className="font-display text-xl font-semibold text-[#ece8df]">
                  Public Roster &amp; Branding
                </h2>
                <p className="mt-0.5 text-xs text-[#8f8a7f]">
                  Allow members to view <code className="dossier-code-chip">/roster</code> and
                  customize the landing page header.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Toggle public roster visibility"
                aria-checked={form.public_roster_enabled}
                onClick={() =>
                  setForm({ ...form, public_roster_enabled: !form.public_roster_enabled })
                }
                className={`min-h-[40px] shrink-0 rounded-[2px] border px-3.5 py-1.5 text-xs font-semibold uppercase tracking-wide transition-colors sm:min-h-[34px] ${
                  form.public_roster_enabled
                    ? "border-[#8d9968] bg-transparent text-[#a8b482] hover:bg-[#1e1e1b]"
                    : "border-[#2c2b28] bg-transparent text-[#8f8a7f] hover:border-[#45433e] hover:text-[#ece8df]"
                }`}
              >
                {form.public_roster_enabled ? "Public" : "Private"}
              </button>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="settings-banner-url"
                  className="mb-1 block text-xs font-medium text-[#b4afa3]"
                >
                  Banner Image URL (optional https://)
                </label>
                <input
                  id="settings-banner-url"
                  type="url"
                  value={form.banner_url ?? ""}
                  onChange={(e) => setForm({ ...form, banner_url: e.target.value || null })}
                  placeholder="https://example.com/banner.png"
                  className="dossier-input min-h-[44px] text-base sm:min-h-0 sm:text-xs"
                />
              </div>
              <div>
                <label
                  htmlFor="settings-tagline"
                  className="mb-1 block text-xs font-medium text-[#b4afa3]"
                >
                  Landing Tagline (optional)
                </label>
                <input
                  id="settings-tagline"
                  type="text"
                  value={form.tagline ?? ""}
                  onChange={(e) => setForm({ ...form, tagline: e.target.value || null })}
                  maxLength={300}
                  placeholder="Short faction intro shown on homepage"
                  className="dossier-input min-h-[44px] text-base sm:min-h-0 sm:text-xs"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="settings-faq-text"
                className="mb-1 block text-xs font-medium text-[#b4afa3]"
              >
                Lore / FAQ (optional, shown on homepage)
              </label>
              <textarea
                id="settings-faq-text"
                rows={4}
                value={form.faq_text ?? ""}
                onChange={(e) => setForm({ ...form, faq_text: e.target.value || null })}
                maxLength={4000}
                placeholder="Share background lore, timezone, or common FAQ answers…"
                className="dossier-input text-base sm:text-xs"
              />
            </div>

            <div>
              <label
                htmlFor="settings-announcement-channel"
                className="mb-1 block text-xs font-medium text-[#b4afa3]"
              >
                Announcement Channel ID (optional Discord snowflake)
              </label>
              <input
                id="settings-announcement-channel"
                type="text"
                inputMode="numeric"
                value={form.announcement_channel_id ?? ""}
                onChange={(e) =>
                  setForm({ ...form, announcement_channel_id: e.target.value || null })
                }
                placeholder="e.g. 123456789012345678"
                className={`dossier-input min-h-[44px] font-mono text-base sm:min-h-0 sm:text-xs ${
                  announcementChannelError ? "dossier-input-error" : ""
                }`}
              />
              {announcementChannelError ? (
                <p className="mt-1 text-xs text-[#d46a6a]">{announcementChannelError}</p>
              ) : (
                <p className="mt-1 text-[11px] text-[#8f8a7f]">
                  Used when &ldquo;Post to Discord&rdquo; is enabled in Announcements. Leave blank to disable Discord cross-posting.
                </p>
              )}
            </div>
          </section>

          {/* Divisions / Squads */}
          <section className="space-y-4 py-8">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-xl font-semibold text-[#ece8df]">
                  Divisions / Squads
                </h2>
                <p className="mt-0.5 text-xs text-[#8f8a7f]">
                  Create squads for your roster. Primary and Secondary Role IDs are optional — leave blank to track on the website only.
                </p>
              </div>
              <button
                type="button"
                disabled={(form.divisions_json ?? []).length >= 25}
                onClick={() => {
                  const list = form.divisions_json ?? [];
                  const nextIdx = list.length + 1;
                  setConfirmDeleteIdx(null);
                  setForm({
                    ...form,
                    divisions_json: [
                      ...list,
                      {
                        id: `division-${nextIdx}-${Date.now().toString(36).slice(-4)}`,
                        name: "",
                        color: "#c4a35a",
                        discordRoleId: null,
                        mirrorDiscordRoleId: null,
                      },
                    ],
                  });
                }}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[2px] border border-[#45433e] bg-transparent px-3 py-1.5 text-xs font-medium text-[#ece8df] transition-colors hover:bg-[#1e1e1b] disabled:opacity-45 sm:min-h-[34px]"
              >
                <Plus className="h-3.5 w-3.5 text-[#b4afa3]" aria-hidden="true" />
                <span>Add Division</span>
              </button>
            </div>

            {(form.divisions_json ?? []).length === 0 ? (
              <p className="py-5 text-xs text-[#8f8a7f]">
                No divisions configured yet. Click &ldquo;Add Division&rdquo; to create your first squad.
              </p>
            ) : (
              <div className="divide-y divide-[#2c2b28] border-t border-[#2c2b28]">
                {(form.divisions_json ?? []).map((div, idx, arr) => {
                  const divErr = divisionErrors[idx];
                  const safeHex = /^#[0-9a-fA-F]{6}$/.test(div.color) ? div.color : "#c4a35a";
                  const moveDivision = (delta: -1 | 1) => {
                    const target = idx + delta;
                    if (target < 0 || target >= arr.length) return;
                    const next = [...arr];
                    const [moved] = next.splice(idx, 1);
                    next.splice(target, 0, moved);
                    setConfirmDeleteIdx(null);
                    setForm({ ...form, divisions_json: next });
                  };
                  return (
                    <div
                      key={div.id || idx}
                      className={`space-y-2 py-3.5 ${divErr ? "border-l-2 border-[#9e3535] pl-3" : ""}`}
                    >
                      <div className="grid gap-2.5 sm:grid-cols-[1fr_auto_1fr_1fr_auto] sm:items-center">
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
                          className="dossier-input min-h-[44px] py-1.5 text-base sm:min-h-0 sm:text-xs"
                        />

                        <div className="flex flex-wrap items-center gap-2.5">
                          <input
                            type="color"
                            value={safeHex}
                            onChange={(e) => {
                              const next = [...(form.divisions_json ?? [])];
                              next[idx] = { ...div, color: e.target.value };
                              setForm({ ...form, divisions_json: next });
                            }}
                            aria-label={`Division ${idx + 1} color`}
                            className="h-9 w-11 cursor-pointer rounded-[2px] border border-[#2c2b28] bg-[#141412] p-0.5"
                          />
                          <span className="inline-flex min-w-[76px] items-center gap-1.5 text-xs text-[#ece8df]">
                            <span
                              className="h-2 w-2 shrink-0 rounded-[1px]"
                              style={{ backgroundColor: safeHex }}
                            />
                            <span className="truncate">{div.name.trim() || "Preview"}</span>
                          </span>
                        </div>

                        <input
                          type="text"
                          value={div.discordRoleId ?? ""}
                          onChange={(e) => {
                            const next = [...(form.divisions_json ?? [])];
                            next[idx] = { ...div, discordRoleId: e.target.value || null };
                            setForm({ ...form, divisions_json: next });
                          }}
                          placeholder="Primary Role ID (optional)"
                          aria-label={`Division ${idx + 1} Primary Discord Role ID`}
                          className="dossier-input min-h-[44px] py-1.5 font-mono text-base sm:min-h-0 sm:text-xs"
                        />

                        <input
                          type="text"
                          value={div.mirrorDiscordRoleId ?? ""}
                          onChange={(e) => {
                            const next = [...(form.divisions_json ?? [])];
                            next[idx] = { ...div, mirrorDiscordRoleId: e.target.value || null };
                            setForm({ ...form, divisions_json: next });
                          }}
                          placeholder="Secondary Role ID (optional)"
                          aria-label={`Division ${idx + 1} Secondary Discord Role ID`}
                          className="dossier-input min-h-[44px] py-1.5 font-mono text-base sm:min-h-0 sm:text-xs"
                        />

                        {confirmDeleteIdx === idx ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                const next = (form.divisions_json ?? []).filter((_, i) => i !== idx);
                                setForm({ ...form, divisions_json: next });
                                setConfirmDeleteIdx(null);
                              }}
                              className="dossier-btn-danger min-h-[40px] px-2.5 py-1 text-xs sm:min-h-[32px]"
                            >
                              Remove
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteIdx(null)}
                              className="min-h-[40px] rounded-[2px] border border-[#2c2b28] px-2 py-1 text-xs text-[#b4afa3] hover:border-[#45433e] hover:text-[#ece8df] sm:min-h-[32px]"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => moveDivision(-1)}
                              disabled={idx === 0}
                              title="Move up"
                              aria-label={`Move ${div.name || `division ${idx + 1}`} up`}
                              className="inline-flex min-h-[40px] items-center justify-center rounded-[2px] border border-[#2c2b28] p-2 text-[#8f8a7f] transition-colors hover:border-[#45433e] hover:text-[#ece8df] disabled:cursor-not-allowed disabled:opacity-30 sm:min-h-[34px]"
                            >
                              <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() => moveDivision(1)}
                              disabled={idx === arr.length - 1}
                              title="Move down"
                              aria-label={`Move ${div.name || `division ${idx + 1}`} down`}
                              className="inline-flex min-h-[40px] items-center justify-center rounded-[2px] border border-[#2c2b28] p-2 text-[#8f8a7f] transition-colors hover:border-[#45433e] hover:text-[#ece8df] disabled:cursor-not-allowed disabled:opacity-30 sm:min-h-[34px]"
                            >
                              <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteIdx(idx)}
                              aria-label={`Remove division ${div.name || idx + 1}`}
                              className="inline-flex min-h-[40px] items-center justify-center rounded-[2px] border border-[#2c2b28] p-2 text-[#8f8a7f] transition-colors hover:border-[#9e3535] hover:text-[#d46a6a] sm:min-h-[34px]"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        )}
                      </div>
                      {divErr ? <p className="text-xs text-[#d46a6a]">{divErr}</p> : null}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Rules & Acknowledgments */}
          <section className="space-y-4 py-8">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-xl font-semibold text-[#ece8df]">
                  Faction Rules (<code className="dossier-code-chip font-mono text-xs">/rules</code>)
                </h2>
                <p className="mt-0.5 text-xs text-[#8f8a7f]">
                  Bump the version (e.g., <code className="dossier-code-chip">v1.1</code>) whenever
                  you want members to re-acknowledge.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <label htmlFor="settings-rules-version" className="text-xs text-[#8f8a7f]">
                  Version
                </label>
                <input
                  id="settings-rules-version"
                  type="text"
                  value={form.rules_version}
                  onChange={(e) => setForm({ ...form, rules_version: e.target.value })}
                  maxLength={32}
                  className="dossier-input min-h-[44px] w-24 py-1.5 font-mono text-base sm:min-h-0 sm:text-xs"
                />
              </div>
            </div>
            <label htmlFor="settings-rules-body" className="sr-only">
              Faction rules body
            </label>
            <textarea
              id="settings-rules-body"
              rows={8}
              value={form.rules_body}
              onChange={(e) => setForm({ ...form, rules_body: e.target.value })}
              maxLength={12000}
              placeholder="Write your faction rules here…"
              className="dossier-input text-base leading-relaxed sm:text-xs"
            />
          </section>

          <div className="pt-6">
            <button
              type="submit"
              disabled={saving || hasValidationErrors}
              className="dossier-btn-primary min-h-[44px] px-5 py-2.5 text-sm"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              <span>Save Settings</span>
            </button>
          </div>
        </form>
      )}

      {/* Sticky Unsaved Changes Bar */}
      {isDirty && form ? (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-[#45433e] bg-[#181816]/95 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur-md">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-[#ece8df]">
              <span className="h-2 w-2 rounded-[1px] bg-[#c4a35a]" aria-hidden="true" />
              <span className="font-medium">
                {hasValidationErrors
                  ? "Fix validation errors before saving"
                  : "You have unsaved changes"}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setForm(savedSnapshot);
                  setConfirmDeleteIdx(null);
                  setError(null);
                }}
                className="inline-flex min-h-[40px] items-center rounded-[2px] border border-[#2c2b28] bg-transparent px-3.5 py-1.5 text-xs font-medium text-[#b4afa3] transition-colors hover:border-[#45433e] hover:text-[#ece8df] disabled:opacity-50"
              >
                Discard
              </button>
              <button
                type="button"
                disabled={saving || hasValidationErrors}
                onClick={() => void handleSave()}
                className="dossier-btn-primary min-h-[40px] px-4 py-1.5 text-xs"
              >
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
                <span>Save Settings</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
