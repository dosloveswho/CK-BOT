"use client";

import { useId, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  FileJson,
  Loader2,
  Play,
  Trash2,
  Upload,
} from "lucide-react";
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
        className: "border-[#34a874]/40 bg-[#34a874]/12 text-[#7fd1aa]",
        bucket: "READY",
      };
    case "already_at_role":
      return {
        label: "No Change",
        className: "border-[#343b4a] bg-[#171a21] text-[#9aa3b2]",
        bucket: "NO_CHANGE",
      };
    case "display_only_role":
      return {
        label: "Read-only",
        className: "border-[#d99a2b]/40 bg-[#d99a2b]/12 text-[#e7b455]",
        bucket: "SKIPPED",
      };
    case "ambiguous_member":
    case "ambiguous_role":
    case "ambiguous_division":
      return {
        label: "Ambiguous",
        className: "border-[#d99a2b]/45 bg-[#d99a2b]/15 text-[#ecc16b]",
        bucket: "SKIPPED",
      };
    case "duplicate_user":
      return {
        label: "Duplicate",
        className: "border-[#343b4a] bg-[#171a21] text-[#9aa3b2]",
        bucket: "SKIPPED",
      };
    default:
      return {
        label: "Skipped",
        className: "border-[#d94f56]/40 bg-[#d94f56]/12 text-[#e6787d]",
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

  const parseEntries = (): unknown[] | null => {
    setError(null);
    const trimmed = jsonText.trim();
    if (!trimmed) {
      setError("Paste a JSON array first (or upload a .json file).");
      return null;
    }
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (!Array.isArray(parsed)) {
        setError('JSON must be an array of objects: [ { "name": "...", "role": "..." } ].');
        return null;
      }
      if (parsed.length === 0) {
        setError("The JSON array is empty.");
        return null;
      }
      if (parsed.length > 100) {
        setError("Maximum 100 entries per batch.");
        return null;
      }
      return parsed;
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
      setJsonText(text);
      setPreviewRows(null);
      setPreviewSummary(null);
      setPreviewStale(false);
      setPreviewFilter("ALL");
      setConfirmingApply(false);
      setError(null);
      setSuccess(null);
      showToast(`Loaded ${file.name}. Click Preview Changes to inspect.`, "info");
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
        className="flex min-h-[56px] w-full items-center justify-between gap-3 px-5 py-4 text-left transition-colors hover:bg-[#171a21]/60"
      >
        <div className="flex items-center gap-2.5">
          <FileJson className="h-4 w-4 shrink-0 text-[#d99a2b]" aria-hidden="true" />
          <div>
            <h2 className="text-sm font-semibold text-[#f3f4f6]">Bulk Role Update (JSON)</h2>
            <p className="text-xs text-[#9aa3b2]">
              Match by partial name/userId with role and/or division — matches Export JSON schema.
            </p>
          </div>
        </div>
        {open ? (
          <ChevronUp className="h-4 w-4 shrink-0 text-[#858e9e]" aria-hidden="true" />
        ) : (
          <ChevronDown className="h-4 w-4 shrink-0 text-[#858e9e]" aria-hidden="true" />
        )}
      </button>

      {open ? (
        <div id={panelId} className="space-y-4 border-t border-[#232732] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-[11px] text-[#858e9e]">
              Accepts name/userId + role/roleName/roleId and/or division + optional reason (max 100 rows)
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
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[#232732] bg-[#171a21] px-3 py-1.5 text-xs font-medium text-[#9aa3b2] hover:border-[#343b4a] hover:text-[#f3f4f6] sm:min-h-0"
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Upload .json</span>
              </button>

              {confirmingExample ? (
                <div className="inline-flex items-center gap-1.5 rounded-lg border border-[#d99a2b]/40 bg-[#d99a2b]/10 px-2.5 py-1 text-xs">
                  <span className="text-[#ecc16b]">Replace input?</span>
                  <button
                    type="button"
                    onClick={applyExample}
                    className="font-semibold text-[#f3f4f6] hover:underline"
                  >
                    Yes
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmingExample(false)}
                    className="text-[#9aa3b2] hover:text-[#f3f4f6]"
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
                  className="min-h-[40px] rounded-lg border border-[#232732] bg-[#171a21] px-2.5 py-1.5 font-mono text-[11px] text-[#9aa3b2] hover:border-[#343b4a] hover:text-[#f3f4f6] sm:min-h-0"
                >
                  Example
                </button>
              )}

              {jsonText || previewRows ? (
                <button
                  type="button"
                  onClick={resetAll}
                  className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-[#232732] bg-[#171a21] px-2.5 py-1.5 text-xs text-[#9aa3b2] hover:border-[#d94f56]/40 hover:text-[#e6787d] sm:min-h-0"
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
            <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 text-xs text-[#9aa3b2] sm:min-h-0">
              <input
                type="checkbox"
                checked={sendDms}
                onChange={(e) => {
                  setSendDms(e.target.checked);
                  setConfirmingApply(false);
                }}
                className="h-4 w-4 accent-[#d99a2b]"
              />
              <span>Send Discord DM to each updated member</span>
            </label>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void runRequest("preview")}
                disabled={loading !== null}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#343b4a] bg-[#171a21] px-4 py-2 text-xs font-semibold text-[#f3f4f6] hover:bg-[#1e222b] disabled:opacity-50 sm:min-h-0"
              >
                {loading === "preview" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                <span>Preview Changes</span>
              </button>

              {previewSummary && previewSummary.ready > 0 && !previewStale ? (
                <button
                  type="button"
                  onClick={handleApplyClick}
                  disabled={loading !== null}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#343b4a] bg-[#f3f4f6] px-4 py-2 text-xs font-semibold text-[#0a0b0e] hover:bg-[#e5e7eb] disabled:opacity-50 sm:min-h-0"
                >
                  {loading === "apply" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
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
                <span className="inline-flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    Queue <strong>{previewSummary.ready}</strong> live Discord update(s)
                    {sendDms ? " and send direct messages to all affected members" : ""}?
                  </span>
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmingApply(false)}
                    className="min-h-[36px] rounded-md border border-[#343b4a] bg-[#171a21] px-3 py-1 text-xs text-[#f3f4f6]"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => void runRequest("apply")}
                    className="min-h-[36px] rounded-md border border-[#343b4a] bg-[#f3f4f6] px-3 py-1 text-xs font-semibold text-[#0a0b0e] hover:bg-[#e5e7eb]"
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
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5 font-mono text-[11px]">
                  {(
                    [
                      { key: "ALL", label: `All: ${previewSummary.total}` },
                      { key: "READY", label: `Ready: ${previewSummary.ready}` },
                      { key: "NO_CHANGE", label: `No Change: ${previewSummary.alreadyAtRole}` },
                      { key: "SKIPPED", label: `Skipped: ${previewSummary.skipped}` },
                    ] as const
                  ).map((chip) => (
                    <button
                      key={chip.key}
                      type="button"
                      onClick={() => setPreviewFilter(chip.key)}
                      className={`min-h-[34px] rounded-lg border px-2.5 py-1 transition-colors sm:min-h-0 ${
                        previewFilter === chip.key
                          ? "border-[#f3f4f6]/45 bg-[#1c2029] text-[#f3f4f6]"
                          : "border-[#232732] bg-[#171a21] text-[#9aa3b2] hover:text-[#f3f4f6]"
                      }`}
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>

                {previewStale ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-[#d99a2b]/40 bg-[#d99a2b]/12 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#e7b455]">
                    Re-preview needed
                  </span>
                ) : null}
              </div>

              <div className={`transition-opacity ${previewStale ? "opacity-55" : ""}`}>
                {/* Desktop Table */}
                <div className="hidden max-h-96 overflow-auto rounded-lg border border-[#232732] md:block">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 border-b border-[#232732] bg-[#111318] font-mono text-[10px] uppercase tracking-wider text-[#858e9e]">
                      <tr>
                        <th className="px-3 py-2">Input</th>
                        <th className="px-3 py-2">Matched Member</th>
                        <th className="px-3 py-2">Change / Note</th>
                        <th className="px-3 py-2 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#232732]/70">
                      {filteredRows.map((row) => {
                        const badge = statusBadge(row.status);
                        return (
                          <tr key={row.index} className="bg-[#111318]/60">
                            <td className="px-3 py-2 font-mono text-[11px] text-[#c9d1df]">
                              <div>{row.inputName || row.inputUserId || "—"}</div>
                              <div className="text-[10px] text-[#858e9e]">
                                {[row.inputRole, row.inputDivision ? `Div: ${row.inputDivision}` : null]
                                  .filter(Boolean)
                                  .join(" · ") || "—"}
                              </div>
                            </td>
                            <td className="px-3 py-2 text-[#f3f4f6]">
                              {row.matchedDisplayName ? (
                                <>
                                  <div className="font-medium">{row.matchedDisplayName}</div>
                                  <div className="font-mono text-[10px] text-[#858e9e]">
                                    @{row.matchedUsername}
                                  </div>
                                </>
                              ) : (
                                <span className="text-[#858e9e]">—</span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-[#9aa3b2]">
                              <div>{row.message}</div>
                              {row.candidates && row.candidates.length > 0 ? (
                                <div className="mt-0.5 font-mono text-[10px] text-[#e7b455]">
                                  Matches: {row.candidates.join(", ")}
                                </div>
                              ) : null}
                            </td>
                            <td className="px-3 py-2 text-right">
                              <span
                                className={`inline-block rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium ${badge.className}`}
                              >
                                {badge.label}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Stacked Cards */}
                <div className="max-h-96 space-y-2 overflow-y-auto md:hidden">
                  {filteredRows.map((row) => {
                    const badge = statusBadge(row.status);
                    return (
                      <div
                        key={row.index}
                        className="space-y-1.5 rounded-lg border border-[#232732] bg-[#111318]/80 p-3 text-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="truncate font-medium text-[#f3f4f6]">
                              {row.matchedDisplayName || row.inputName || row.inputUserId || "—"}
                            </div>
                            <div className="font-mono text-[10px] text-[#858e9e]">
                              {[row.inputRole, row.inputDivision ? `Div: ${row.inputDivision}` : null]
                                .filter(Boolean)
                                .join(" · ") || "—"}
                            </div>
                          </div>
                          <span
                            className={`shrink-0 rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#9aa3b2]">{row.message}</p>
                        {row.candidates && row.candidates.length > 0 ? (
                          <p className="font-mono text-[10px] text-[#e7b455]">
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
