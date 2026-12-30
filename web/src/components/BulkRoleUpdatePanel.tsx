"use client";

import { useId, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Loader2, Play, Trash2, Upload } from "lucide-react";
import type { BulkPreviewRow, BulkRowStatus } from "@/lib/bulkRoleMatch";
import type { ApiErrorResponse } from "@/lib/types";
import { InlineAlert } from "./InlineAlert";
import { useToast } from "./ToastProvider";

interface BulkRoleUpdatePanelProps {
  onApplied: () => Promise<void> | void;
}

type PreviewFilter = "ALL" | "READY" | "NO_CHANGE" | "SKIPPED";

const EXAMPLE_JSON = `[
  { "name": "Zaid", "role": "Senior", "division": "Ajang-Ajang", "reason": "Sync" },
  { "name": "Marcus", "division": "Lucky Nine", "reason": "Squad transfer" }
]`;

function statusBadge(status: BulkRowStatus): { label: string; className: string; bucket: PreviewFilter } {
  switch (status) {
    case "ready":
      return {
        label: "Ready",
        className: "text-[11px] font-medium uppercase tracking-wide text-[#a8b482]",
        bucket: "READY",
      };
    case "already_at_role":
      return {
        label: "No Change",
        className: "text-[11px] font-medium uppercase tracking-wide text-[#8f8a7f]",
        bucket: "NO_CHANGE",
      };
    case "display_only_role":
      return {
        label: "Read-only",
        className:
          "rounded-[2px] border border-[#c4a35a]/60 px-1.5 py-0.5 text-[11px] font-medium uppercase tracking-wide text-[#d1b470]",
        bucket: "SKIPPED",
      };
    case "ambiguous_member":
    case "ambiguous_role":
    case "ambiguous_division":
      return {
        label: "Ambiguous",
        className: "text-[11px] font-medium uppercase tracking-wide text-[#d1b470]",
        bucket: "SKIPPED",
      };
    case "duplicate_user":
      return {
        label: "Duplicate",
        className: "text-[11px] font-medium uppercase tracking-wide text-[#8f8a7f]",
        bucket: "SKIPPED",
      };
    default:
      return {
        label: "Skipped",
        className: "text-[11px] font-medium uppercase tracking-wide text-[#d46a6a]",
        bucket: "SKIPPED",
      };
  }
}

export function BulkRoleUpdatePanel({ onApplied }: BulkRoleUpdatePanelProps) {
  const { showToast } = useToast();
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [jsonText, setJsonText] = useState("");
  const [sendDms, setSendDms] = useState(false);
  const [loading, setLoading] = useState<null | "preview" | "apply">(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [previewStale, setPreviewStale] = useState(false);
  const [previewFilter, setPreviewFilter] = useState<PreviewFilter>("ALL");
  const [confirmingApply, setConfirmingApply] = useState(false);
  const [confirmingExample, setConfirmingExample] = useState(false);

  const [previewSummary, setPreviewSummary] = useState<{
    total: number;
    ready: number;
    alreadyAtRole: number;
    skipped: number;
  } | null>(null);
  const [previewRows, setPreviewRows] = useState<BulkPreviewRow[] | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

function extractBulkEntries(parsed: unknown): { entries: unknown[]; fromBackup: boolean } | null {
  if (Array.isArray(parsed)) {
    return { entries: parsed, fromBackup: false };
  }
  if (
    parsed &&
    typeof parsed === "object" &&
    "bulkSyncEntries" in parsed &&
    Array.isArray((parsed as { bulkSyncEntries: unknown }).bulkSyncEntries)
  ) {
    return {
      entries: (parsed as { bulkSyncEntries: unknown[] }).bulkSyncEntries,
      fromBackup: true,
    };
  }
  return null;
}

  const parseEntries = (): unknown[] | null => {
    setError(null);
    const trimmed = jsonText.trim();
    if (!trimmed) {
      setError("Paste a JSON array or Export Backup file first (or upload a .json file).");
      return null;
    }
    try {
      const parsed: unknown = JSON.parse(trimmed);
      const extracted = extractBulkEntries(parsed);
      if (!extracted) {
        setError('JSON must be an array of objects or an Export Backup JSON containing "bulkSyncEntries".');
        return null;
      }
      if (extracted.entries.length === 0) {
        setError(extracted.fromBackup ? "Backup bulkSyncEntries array is empty." : "The JSON array is empty.");
        return null;
      }
      if (extracted.entries.length > 100) {
        setError("Maximum 100 entries per batch.");
        return null;
      }
      return extracted.entries;
    } catch {
      setError("Invalid JSON syntax. Check commas, quotes, and brackets.");
      return null;
    }
  };

  const resetAll = () => {
    setJsonText("");
    setPreviewRows(null);
    setPreviewSummary(null);
    setPreviewStale(false);
    setPreviewFilter("ALL");
    setConfirmingApply(false);
    setConfirmingExample(false);
    setError(null);
    setSuccess(null);
  };

  const applyExample = () => {
    setJsonText(EXAMPLE_JSON);
    setPreviewRows(null);
    setPreviewSummary(null);
    setPreviewStale(false);
    setPreviewFilter("ALL");
    setConfirmingApply(false);
    setConfirmingExample(false);
    setError(null);
    setSuccess(null);
  };

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      let nextText = text;
      let toastMessage = `Loaded ${file.name}. Click Preview Changes to inspect.`;
      try {
        const parsed: unknown = JSON.parse(text);
        const extracted = extractBulkEntries(parsed);
        if (extracted?.fromBackup) {
          nextText = JSON.stringify(extracted.entries, null, 2);
          toastMessage = `Extracted ${extracted.entries.length} entry(ies) from ${file.name} (bulkSyncEntries). Click Preview Changes.`;
        }
      } catch {
        // Leave raw text in place so Preview Changes reports the syntax error clearly.
      }
      setJsonText(nextText);
      setPreviewRows(null);
      setPreviewSummary(null);
      setPreviewStale(false);
      setPreviewFilter("ALL");
      setConfirmingApply(false);
      setError(null);
      setSuccess(null);
      showToast(toastMessage, "info");
    } catch {
      setError("Could not read that file.");
    } finally {
      event.target.value = "";
    }
  };

  const runRequest = async (mode: "preview" | "apply") => {
    const entries = parseEntries();
    if (!entries) return;

    setLoading(mode);
    setError(null);
    setSuccess(null);
    setConfirmingApply(false);
    try {
      const res = await fetch("/api/staff/roster/bulk", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, sendDms, entries }),
      });

      const payload = (await res.json().catch(() => null)) as
        | {
            mode?: "preview" | "apply";
            summary?: { total: number; ready: number; alreadyAtRole: number; skipped: number };
            queuedCount?: number;
            alreadyAtRoleCount?: number;
            skippedCount?: number;
            rows?: BulkPreviewRow[];
          }
        | ApiErrorResponse
        | null;

      if (!res.ok) {
        const msg = (payload as ApiErrorResponse | null)?.error || "Bulk update request failed.";
        setError(msg);
        showToast(msg, "error");
        return;
      }

      if (mode === "preview") {
        const p = payload as {
          summary: { total: number; ready: number; alreadyAtRole: number; skipped: number };
          rows: BulkPreviewRow[];
        };
        setPreviewSummary(p.summary);
        setPreviewRows(p.rows);
        setPreviewStale(false);
        setPreviewFilter("ALL");
      } else {
        const p = payload as {
          queuedCount: number;
          alreadyAtRoleCount: number;
          skippedCount: number;
          rows: BulkPreviewRow[];
        };
        setPreviewRows(p.rows);
        setPreviewStale(false);
        setPreviewSummary({
          total: p.rows.length,
          ready: 0,
          alreadyAtRole: p.alreadyAtRoleCount,
          skipped: p.skippedCount,
        });
        const msg = `Queued ${p.queuedCount} role update(s). (${p.alreadyAtRoleCount} already matched, ${p.skippedCount} skipped.)`;
        setSuccess(msg);
        showToast(msg, "success");
        await onApplied();
      }
    } catch {
      const msg = "Network error while processing bulk update.";
      setError(msg);
      showToast(msg, "error");
    } finally {
      setLoading(null);
    }
  };

  const handleApplyClick = () => {
    if (!previewSummary || previewSummary.ready <= 0 || previewStale) return;
    if ((sendDms || previewSummary.ready > 10) && !confirmingApply) {
      setConfirmingApply(true);
      return;
    }
    void runRequest("apply");
  };

  const filteredRows = useMemo(() => {
    if (!previewRows) return [];
    if (previewFilter === "ALL") return previewRows;
    return previewRows.filter((row) => statusBadge(row.status).bucket === previewFilter);
  }, [previewRows, previewFilter]);

  return (
    <section className="dossier-card overflow-hidden">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-[56px] w-full items-center justify-between gap-3 px-5 py-4 text-left transition-colors hover:bg-[#1e1e1b]"
      >
        <div>
          <h2 className="font-display text-lg font-semibold text-[#ece8df]">
            Bulk Role Update (JSON)
          </h2>
          <p className="text-xs text-[#8f8a7f]">
            Match by partial name or userId with role and/or division — matches Export JSON schema.
          </p>
        </div>
        {open ? (
          <ChevronUp className="h-4 w-4 shrink-0 text-[#8f8a7f]" aria-hidden="true" />
        ) : (
          <ChevronDown className="h-4 w-4 shrink-0 text-[#8f8a7f]" aria-hidden="true" />
        )}
      </button>

      {open ? (
        <div id={panelId} className="space-y-4 border-t border-[#2c2b28] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-[11px] text-[#8f8a7f]">
              array or Export Backup JSON · userId/name + role/roleId and/or division (max 100 rows)
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                onChange={handleFileUpload}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[2px] border border-[#2c2b28] bg-transparent px-3 py-1.5 text-xs font-medium text-[#b4afa3] transition-colors hover:border-[#45433e] hover:text-[#ece8df] sm:min-h-[32px]"
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Upload .json</span>
              </button>

              {confirmingExample ? (
                <div className="inline-flex min-h-[40px] items-center gap-2 rounded-[2px] border border-[#c4a35a]/60 bg-[#141412] px-2.5 py-1 text-xs sm:min-h-[32px]">
                  <span className="text-[#d1b470]">Replace input?</span>
                  <button
                    type="button"
                    onClick={applyExample}
                    className="font-semibold text-[#ece8df] hover:underline"
                  >
                    Yes
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmingExample(false)}
                    className="text-[#8f8a7f] hover:text-[#ece8df]"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    if (jsonText.trim().length > 0 && jsonText.trim() !== EXAMPLE_JSON.trim()) {
                      setConfirmingExample(true);
                    } else {
                      applyExample();
                    }
                  }}
                  className="min-h-[40px] rounded-[2px] border border-[#2c2b28] bg-transparent px-2.5 py-1.5 text-xs font-medium text-[#b4afa3] transition-colors hover:border-[#45433e] hover:text-[#ece8df] sm:min-h-[32px]"
                >
                  Example
                </button>
              )}

              {jsonText || previewRows ? (
                <button
                  type="button"
                  onClick={resetAll}
                  className="inline-flex min-h-[40px] items-center gap-1 rounded-[2px] border border-[#2c2b28] bg-transparent px-2.5 py-1.5 text-xs text-[#b4afa3] transition-colors hover:border-[#9e3535] hover:text-[#d46a6a] sm:min-h-[32px]"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Clear</span>
                </button>
              ) : null}
            </div>
          </div>

          <textarea
            aria-label="Bulk role update JSON payload"
            rows={8}
            value={jsonText}
            onChange={(e) => {
              setJsonText(e.target.value);
              setConfirmingApply(false);
              setConfirmingExample(false);
              if (previewRows) {
                setPreviewStale(true);
              }
            }}
            placeholder={EXAMPLE_JSON}
            spellCheck={false}
            className="dossier-input font-mono text-base leading-relaxed sm:text-xs"
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 text-xs text-[#b4afa3] sm:min-h-[32px]">
              <input
                type="checkbox"
                checked={sendDms}
                onChange={(e) => {
                  setSendDms(e.target.checked);
                  setConfirmingApply(false);
                }}
                className="h-4 w-4 accent-[#c4a35a]"
              />
              <span>Send Discord DM to each updated member</span>
            </label>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void runRequest("preview")}
                disabled={loading !== null}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[2px] border border-[#45433e] bg-transparent px-4 py-2 text-xs font-semibold text-[#ece8df] transition-colors hover:bg-[#1e1e1b] disabled:opacity-50 sm:min-h-[36px]"
              >
                {loading === "preview" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : null}
                <span>Preview Changes</span>
              </button>

              {previewSummary && previewSummary.ready > 0 && !previewStale ? (
                <button
                  type="button"
                  onClick={handleApplyClick}
                  disabled={loading !== null}
                  className="dossier-btn-primary min-h-[44px] px-4 py-2 text-xs sm:min-h-[36px]"
                >
                  {loading === "apply" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>Queue {previewSummary.ready} Update(s)</span>
                </button>
              ) : null}
            </div>
          </div>

          {confirmingApply && previewSummary ? (
            <InlineAlert variant="warning">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span>
                  Queue <strong>{previewSummary.ready}</strong> live Discord update(s)
                  {sendDms ? " and send direct messages to all affected members" : ""}?
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmingApply(false)}
                    className="min-h-[40px] rounded-[2px] border border-[#2c2b28] bg-transparent px-3 py-1 text-xs text-[#ece8df] hover:border-[#45433e] sm:min-h-[32px]"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => void runRequest("apply")}
                    className="dossier-btn-primary min-h-[40px] px-3 py-1 text-xs sm:min-h-[32px]"
                  >
                    Confirm &amp; Queue
                  </button>
                </div>
              </div>
            </InlineAlert>
          ) : null}

          {error ? <InlineAlert variant="error">{error}</InlineAlert> : null}
          {success ? <InlineAlert variant="success">{success}</InlineAlert> : null}

          {previewSummary && previewRows ? (
            <div className="space-y-3 pt-1">
              <div className="flex flex-wrap items-end justify-between gap-2 border-b border-[#2c2b28]">
                <div className="flex flex-wrap gap-4 text-xs">
                  {(
                    [
                      { key: "ALL", label: "All", count: previewSummary.total },
                      { key: "READY", label: "Ready", count: previewSummary.ready },
                      { key: "NO_CHANGE", label: "No Change", count: previewSummary.alreadyAtRole },
                      { key: "SKIPPED", label: "Skipped", count: previewSummary.skipped },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setPreviewFilter(tab.key)}
                      className={`-mb-px inline-flex min-h-[40px] items-center gap-1.5 border-b-2 pb-2 text-xs font-medium transition-colors sm:min-h-[34px] ${
                        previewFilter === tab.key
                          ? "border-[#ece8df] text-[#ece8df]"
                          : "border-transparent text-[#8f8a7f] hover:text-[#ece8df]"
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span className="font-mono text-[11px] text-[#8f8a7f]">{tab.count}</span>
                    </button>
                  ))}
                </div>

                {previewStale ? (
                  <span className="mb-2 rounded-[2px] border border-[#c4a35a]/60 px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide text-[#d1b470]">
                    Re-preview needed
                  </span>
                ) : null}
              </div>

              <div className={`transition-opacity ${previewStale ? "opacity-55" : ""}`}>
                {/* Desktop Table */}
                <div className="hidden max-h-96 overflow-auto md:block">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 border-b border-[#2c2b28] bg-[#141412] text-[11px] font-medium uppercase tracking-[0.06em] text-[#8f8a7f]">
                      <tr>
                        <th className="px-3 py-2 font-medium">Input</th>
                        <th className="px-3 py-2 font-medium">Matched Member</th>
                        <th className="px-3 py-2 font-medium">Change / Note</th>
                        <th className="px-3 py-2 text-right font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#2c2b28]">
                      {filteredRows.map((row) => {
                        const badge = statusBadge(row.status);
                        return (
                          <tr key={row.index} className="transition-colors hover:bg-[#1e1e1b]">
                            <td className="px-3 py-2.5 font-mono text-[11px] text-[#b4afa3]">
                              <div>{row.inputName || row.inputUserId || "—"}</div>
                              <div className="text-[10px] text-[#8f8a7f]">
                                {[row.inputRole, row.inputDivision ? `Div: ${row.inputDivision}` : null]
                                  .filter(Boolean)
                                  .join(" · ") || "—"}
                              </div>
                            </td>
                            <td className="px-3 py-2.5 text-[#ece8df]">
                              {row.matchedDisplayName ? (
                                <>
                                  <div className="font-medium">{row.matchedDisplayName}</div>
                                  <div className="font-mono text-[10px] text-[#8f8a7f]">
                                    @{row.matchedUsername}
                                  </div>
                                </>
                              ) : (
                                <span className="text-[#8f8a7f]">—</span>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-[#b4afa3]">
                              <div>{row.message}</div>
                              {row.candidates && row.candidates.length > 0 ? (
                                <div className="mt-0.5 font-mono text-[10px] text-[#d1b470]">
                                  Matches: {row.candidates.join(", ")}
                                </div>
                              ) : null}
                            </td>
                            <td className="px-3 py-2.5 text-right">
                              <span className={`inline-block ${badge.className}`}>{badge.label}</span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Stacked Rows */}
                <div className="max-h-96 divide-y divide-[#2c2b28] overflow-y-auto md:hidden">
                  {filteredRows.map((row) => {
                    const badge = statusBadge(row.status);
                    return (
                      <div key={row.index} className="space-y-1.5 py-3 text-xs">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="truncate font-medium text-[#ece8df]">
                              {row.matchedDisplayName || row.inputName || row.inputUserId || "—"}
                            </div>
                            <div className="font-mono text-[10px] text-[#8f8a7f]">
                              {[row.inputRole, row.inputDivision ? `Div: ${row.inputDivision}` : null]
                                .filter(Boolean)
                                .join(" · ") || "—"}
                            </div>
                          </div>
                          <span className={`shrink-0 ${badge.className}`}>{badge.label}</span>
                        </div>
                        <p className="text-[11px] text-[#b4afa3]">{row.message}</p>
                        {row.candidates && row.candidates.length > 0 ? (
                          <p className="font-mono text-[10px] text-[#d1b470]">
                            Matches: {row.candidates.join(", ")}
                          </p>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
