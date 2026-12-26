"use client";

import { useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileJson,
  Loader2,
  Play,
  Upload,
} from "lucide-react";
import type { BulkPreviewRow, BulkRowStatus } from "@/lib/bulkRoleMatch";
import type { ApiErrorResponse } from "@/lib/types";

interface BulkRoleUpdatePanelProps {
  onApplied: () => Promise<void> | void;
}

const EXAMPLE_JSON = `[
  { "name": "Zaid", "role": "Senior", "division": "Ajang-Ajang", "reason": "Sync" },
  { "name": "Marcus", "division": "Lucky Nine", "reason": "Squad transfer" }
]`;

function statusBadge(status: BulkRowStatus): { label: string; className: string } {
  switch (status) {
    case "ready":
      return {
        label: "Ready",
        className: "border-[#34a874]/40 bg-[#34a874]/12 text-[#7fd1aa]",
      };
    case "already_at_role":
      return {
        label: "No Change",
        className: "border-[#343b4a] bg-[#171a21] text-[#9aa3b2]",
      };
    case "display_only_role":
      return {
        label: "Display Only",
        className: "border-[#d99a2b]/40 bg-[#d99a2b]/12 text-[#e7b455]",
      };
    case "ambiguous_member":
    case "ambiguous_role":
    case "ambiguous_division":
      return {
        label: "Ambiguous",
        className: "border-[#d99a2b]/45 bg-[#d99a2b]/15 text-[#ecc16b]",
      };
    case "duplicate_user":
      return {
        label: "Duplicate",
        className: "border-[#343b4a] bg-[#171a21] text-[#9aa3b2]",
      };
    default:
      return {
        label: "Skipped",
        className: "border-[#d94f56]/40 bg-[#d94f56]/12 text-[#e6787d]",
      };
  }
}

export function BulkRoleUpdatePanel({ onApplied }: BulkRoleUpdatePanelProps) {
  const [open, setOpen] = useState(false);
  const [jsonText, setJsonText] = useState("");
  const [sendDms, setSendDms] = useState(false);
  const [loading, setLoading] = useState<null | "preview" | "apply">(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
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
        setError("JSON must be an array of objects: [ { \"name\": \"...\", \"role\": \"...\" } ].");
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

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setJsonText(text);
      setPreviewRows(null);
      setPreviewSummary(null);
      setError(null);
      setSuccess(null);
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
        setError((payload as ApiErrorResponse | null)?.error || "Bulk update request failed.");
        return;
      }

      if (mode === "preview") {
        const p = payload as {
          summary: { total: number; ready: number; alreadyAtRole: number; skipped: number };
          rows: BulkPreviewRow[];
        };
        setPreviewSummary(p.summary);
        setPreviewRows(p.rows);
      } else {
        const p = payload as {
          queuedCount: number;
          alreadyAtRoleCount: number;
          skippedCount: number;
          rows: BulkPreviewRow[];
        };
        setPreviewRows(p.rows);
        setPreviewSummary({
          total: p.rows.length,
          ready: 0,
          alreadyAtRole: p.alreadyAtRoleCount,
          skipped: p.skippedCount,
        });
        setSuccess(
          `Queued ${p.queuedCount} role update(s) for the Discord bot! (${p.alreadyAtRoleCount} already matched, ${p.skippedCount} skipped.)`,
        );
        await onApplied();
      }
    } catch {
      setError("Network error while processing bulk update.");
    } finally {
      setLoading(null);
    }
  };

  return (
    <section className="dossier-card overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left transition-colors hover:bg-[#171a21]/60"
      >
        <div className="flex items-center gap-2.5">
          <FileJson className="h-4 w-4 text-[#d99a2b]" />
          <div>
            <h2 className="text-sm font-semibold text-[#f3f4f6]">Bulk Role Update (JSON)</h2>
            <p className="text-xs text-[#9aa3b2]">
              Match by partial name/userId with role and/or division — always previewed first.
            </p>
          </div>
        </div>
        {open ? (
          <ChevronUp className="h-4 w-4 shrink-0 text-[#697282]" />
        ) : (
          <ChevronDown className="h-4 w-4 shrink-0 text-[#697282]" />
        )}
      </button>

      {open ? (
        <div className="space-y-4 border-t border-[#232732] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-[11px] text-[#697282]">
              Accepts name/userId + role/roleName/roleId and/or division + optional reason (max 100 rows)
            </span>
            <div className="flex items-center gap-2">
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
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#232732] bg-[#171a21] px-3 py-1.5 text-xs font-medium text-[#9aa3b2] hover:border-[#343b4a] hover:text-[#f3f4f6]"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>Upload .json</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setJsonText(EXAMPLE_JSON);
                  setPreviewRows(null);
                  setPreviewSummary(null);
                  setError(null);
                }}
                className="rounded-lg border border-[#232732] bg-[#171a21] px-2.5 py-1.5 font-mono text-[11px] text-[#9aa3b2] hover:border-[#343b4a] hover:text-[#f3f4f6]"
              >
                Example
              </button>
            </div>
          </div>

          <textarea
            rows={8}
            value={jsonText}
            onChange={(e) => {
              setJsonText(e.target.value);
              setPreviewRows(null);
              setPreviewSummary(null);
            }}
            placeholder={EXAMPLE_JSON}
            spellCheck={false}
            className="dossier-input font-mono text-xs leading-relaxed"
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#9aa3b2]">
              <input
                type="checkbox"
                checked={sendDms}
                onChange={(e) => setSendDms(e.target.checked)}
                className="h-3.5 w-3.5 accent-[#d99a2b]"
              />
              <span>Send Discord DM to each updated member</span>
            </label>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void runRequest("preview")}
                disabled={loading !== null}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#343b4a] bg-[#171a21] px-4 py-2 text-xs font-semibold text-[#f3f4f6] hover:bg-[#1e222b] disabled:opacity-50"
              >
                {loading === "preview" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                <span>Preview Changes</span>
              </button>

              {previewSummary && previewSummary.ready > 0 ? (
                <button
                  type="button"
                  onClick={() => void runRequest("apply")}
                  disabled={loading !== null}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#d99a2b] bg-[#d99a2b] px-4 py-2 text-xs font-semibold text-[#0a0b0e] hover:bg-[#e5a83c] disabled:opacity-50"
                >
                  {loading === "apply" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Play className="h-3.5 w-3.5" />
                  )}
                  <span>Confirm &amp; Queue {previewSummary.ready} Update(s)</span>
                </button>
              ) : null}
            </div>
          </div>

          {error ? (
            <div className="flex items-start gap-2 rounded-lg border border-[#d94f56]/35 bg-[#d94f56]/10 px-3.5 py-2.5 text-xs text-[#e6787d]">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          ) : null}

          {success ? (
            <div className="flex items-start gap-2 rounded-lg border border-[#34a874]/35 bg-[#34a874]/10 px-3.5 py-2.5 text-xs text-[#7fd1aa]">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{success}</span>
            </div>
          ) : null}

          {previewSummary && previewRows ? (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2 font-mono text-[11px]">
                <span className="rounded border border-[#232732] bg-[#171a21] px-2 py-1 text-[#9aa3b2]">
                  Total: {previewSummary.total}
                </span>
                <span className="rounded border border-[#34a874]/35 bg-[#34a874]/10 px-2 py-1 text-[#7fd1aa]">
                  Ready: {previewSummary.ready}
                </span>
                <span className="rounded border border-[#343b4a] bg-[#171a21] px-2 py-1 text-[#9aa3b2]">
                  No Change: {previewSummary.alreadyAtRole}
                </span>
                <span className="rounded border border-[#d94f56]/35 bg-[#d94f56]/10 px-2 py-1 text-[#e6787d]">
                  Skipped: {previewSummary.skipped}
                </span>
              </div>

              <div className="max-h-96 overflow-auto rounded-lg border border-[#232732]">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 border-b border-[#232732] bg-[#111318] font-mono text-[10px] uppercase tracking-wider text-[#697282]">
                    <tr>
                      <th className="px-3 py-2">Input</th>
                      <th className="px-3 py-2">Matched Member</th>
                      <th className="px-3 py-2">Change / Note</th>
                      <th className="px-3 py-2 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#232732]/70">
                    {previewRows.map((row) => {
                      const badge = statusBadge(row.status);
                      return (
                        <tr key={row.index} className="bg-[#0f1116]">
                          <td className="px-3 py-2 font-mono text-[11px] text-[#c9d1df]">
                            <div>{row.inputName || row.inputUserId || "—"}</div>
                            <div className="text-[10px] text-[#697282]">
                              {[row.inputRole, row.inputDivision ? `Div: ${row.inputDivision}` : null]
                                .filter(Boolean)
                                .join(" · ") || "—"}
                            </div>
                          </td>
                          <td className="px-3 py-2 text-[#f3f4f6]">
                            {row.matchedDisplayName ? (
                              <>
                                <div className="font-medium">{row.matchedDisplayName}</div>
                                <div className="font-mono text-[10px] text-[#697282]">
                                  @{row.matchedUsername}
                                </div>
                              </>
                            ) : (
                              <span className="text-[#697282]">—</span>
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
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
