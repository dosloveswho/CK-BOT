import { EmbedBuilder } from "discord.js";
import { ApplicationRow } from "../types";
import { escapeMarkdownAndLinks, truncateSafe } from "./sanitize";

export const COLORS = {
  primary: 0x2b2d31,
  pending: 0xf5a623,
  approved: 0x43b581,
  rejected: 0xed4245,
  declined: 0x747f8d,
  orphaned: 0x5c6470,
  info: 0x5865f2,
  ck: 0x992d22,
} as const;

export const EMBED_LIMITS = {
  title: 256,
  description: 4096,
  fieldName: 256,
  fieldValue: 1024,
  footer: 2048,
  fields: 25,
  total: 6000,
} as const;

// Leave headroom under Discord's 6,000-character total embed limit.
const SAFE_TOTAL_BUDGET = 5900;
const TRUNCATION_FOOTER_NOTE = "Some content was truncated to fit Discord limits.";

type ExtendedApplicationRow = ApplicationRow & {
  submitted_at?: string | null;
  deleted_at?: string | null;
};

type EmbedBudget = {
  used: number;
  fieldsAdded: number;
  truncated: boolean;
};

export function formatAgreementVersion(version?: string | null): string {
  if (!version) return "unknown";
  const cleaned = version.trim();
  if (!cleaned) return "unknown";
  const normalized = cleaned.replace(/^v+/i, "");
  return normalized.length > 0 ? `v${normalized}` : "unknown";
}

export function formatDiscordTimestamp(
  iso?: string | null,
  style: "f" | "F" | "R" | "d" | "D" | "t" | "T" = "f",
): string {
  if (!iso) return "unknown time";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "unknown time";
  return `<t:${Math.floor(ms / 1000)}:${style}>`;
}

export function safeSetTimestamp(embed: EmbedBuilder, value?: string | Date | null): EmbedBuilder {
  if (!value) return embed;
  const ms = value instanceof Date ? value.getTime() : Date.parse(value);
  if (Number.isFinite(ms)) {
    embed.setTimestamp(new Date(ms));
  }
  return embed;
}

function addSafeField(
  embed: EmbedBuilder,
  budget: EmbedBudget,
  rawName: string,
  rawValue: string,
  inline = false,
): void {
  if (budget.fieldsAdded >= EMBED_LIMITS.fields) {
    budget.truncated = true;
    return;
  }

  const name = truncateSafe(rawName.trim() || "Field", EMBED_LIMITS.fieldName);
  const valueBase = rawValue.length > 0 ? rawValue : "—";
  const remainingForField = SAFE_TOTAL_BUDGET - budget.used - name.length;

  if (remainingForField <= 0) {
    budget.truncated = true;
    return;
  }

  const valueLimit = Math.min(EMBED_LIMITS.fieldValue, remainingForField);
  const value = truncateSafe(valueBase, valueLimit);
  if (value.length < valueBase.length) {
    budget.truncated = true;
  }

  embed.addFields({ name, value: value || "—", inline });
  budget.used += name.length + (value || "—").length;
  budget.fieldsAdded += 1;
}

function applySafeFooter(embed: EmbedBuilder, budget: EmbedBudget, rawText: string, forceTruncationNote = false): void {
  const note = forceTruncationNote || budget.truncated ? ` • ${TRUNCATION_FOOTER_NOTE}` : "";
  const full = `${rawText}${note}`.trim();
  const maxFooter = Math.min(EMBED_LIMITS.footer, Math.max(0, SAFE_TOTAL_BUDGET - budget.used));
  if (maxFooter <= 0 || full.length === 0) return;
  const text = truncateSafe(full, maxFooter);
  if (text.length > 0) {
    embed.setFooter({ text });
    budget.used += text.length;
  }
}

export function formatStatusBadge(status: ApplicationRow["status"] | "ORPHANED"): string {
  switch (status) {
    case "APPROVED":
      return "✅ Approved";
    case "REJECTED":
      return "❌ Rejected";
    case "DECLINED":
      return "🚫 Declined";
    case "CK":
      return "💀 CK (Character Killed)";
    case "ORPHANED":
      return "⚠️ Orphaned";
    case "PENDING":
      return "⏳ Pending";
    default:
      return escapeMarkdownAndLinks(String(status));
  }
}

export function statusColor(status: ApplicationRow["status"] | "ORPHANED"): number {
  switch (status) {
    case "APPROVED":
      return COLORS.approved;
    case "REJECTED":
      return COLORS.rejected;
    case "DECLINED":
      return COLORS.declined;
    case "ORPHANED":
      return COLORS.orphaned;
    case "CK":
      return COLORS.ck;
    default:
      return COLORS.pending;
  }
}

export function buildPanelEmbed(agreementVersion?: string): EmbedBuilder {
  const title = "Faction Membership Application";
  const description = truncateSafe(
    [
      "Welcome to the faction membership application center.",
      "",
      "Before applying, you will be asked to review and accept the **Character Kill (CK) Agreement** covering faction confidentiality and in-character consequences.",
      "",
      "**What to expect**",
      "• **2 short steps** (~2–3 minutes total)",
      "• Private ticket channel created for staff review",
      "• Mandatory acknowledgment of the CK Agreement before submission",
    ].join("\n"),
    EMBED_LIMITS.description,
  );

  const embed = new EmbedBuilder().setColor(COLORS.primary).setTitle(title).setDescription(description);
  const footerText = agreementVersion
    ? `2-step application • Agreement ${formatAgreementVersion(agreementVersion)}`
    : "2-step application • Read the CK Agreement before submitting";
  embed.setFooter({ text: truncateSafe(footerText, EMBED_LIMITS.footer) });
  return embed;
}

export function buildCkAgreementEmbed(version: string): EmbedBuilder {
  const title = "Character Kill (CK) Agreement";
  const description = truncateSafe(
    [
      "All information, discussions, plans, identities, and internal activities shared within this fictional roleplay faction are confidential within the server's roleplay setting.",
      "",
      "By joining, you acknowledge and agree to the following:",
      "",
      "**1. Information Leaks**",
      "Deliberately leaking confidential faction information to outsiders or unauthorized players may result in disciplinary action.",
      "",
      "**2. Character Kill**",
      "If found responsible for intentionally leaking sensitive in-character information, your character may face a permanent Character Kill (CK), subject to server rules and staff approval.",
      "",
      "**3. Evidence and Investigation**",
      "Any allegation must be supported by sufficient evidence and reviewed by appropriate server staff.",
      "",
      "**4. Roleplay Boundaries**",
      "This agreement applies exclusively to fictional character actions and in-game consequences. It never authorizes real-life threats, harassment, or retaliation.",
      "",
      "> ⚠️ **5. Leaving the Faction (Mandatory CK)**",
      "> **If your character leaves the faction for any reason — on good terms or bad terms — your character is subject to a mandatory Character Kill (CK), consistent with server rules and staff approval.**",
      "",
      "**6. Acknowledgment**",
      "You understand these consequences and voluntarily accept these roleplay conditions.",
      "",
      "**Applicant Acknowledgment:** Click **Agree and Continue** only if you have read, understood, and accepted all six clauses above.",
    ].join("\n"),
    EMBED_LIMITS.description,
  );

  return new EmbedBuilder()
    .setColor(COLORS.info)
    .setTitle(title)
    .setDescription(description)
    .setFooter({ text: truncateSafe(`Agreement version ${formatAgreementVersion(version)}`, EMBED_LIMITS.footer) });
}

export function buildApplicationSummaryEmbed(app: ApplicationRow): EmbedBuilder {
  const extApp = app as ExtendedApplicationRow;
  const title = "Faction Membership Application";
  const baseFooter = `Application ID: ${app.id}`;
  // Reserve footer space upfront so fields never squeeze out the Application ID.
  const reservedFooter = baseFooter.length + TRUNCATION_FOOTER_NOTE.length + 4;
  const budget: EmbedBudget = {
    used: title.length + reservedFooter,
    fieldsAdded: 0,
    truncated: false,
  };

  const embed = new EmbedBuilder().setColor(statusColor(app.status)).setTitle(title);

  const safeUsername = escapeMarkdownAndLinks(app.username || "unknown");
  const statusValue =
    app.status === "PENDING" && !app.agreement_accepted
      ? `${formatStatusBadge(app.status)} • ⚠️ Agreement Pending`
      : formatStatusBadge(app.status);

  addSafeField(embed, budget, "Applicant", `<@${app.user_id}> (${safeUsername})\nID: \`${app.user_id}\``, false);
  addSafeField(embed, budget, "Status", statusValue, false);

  if (app.discord_username && app.discord_username.trim().toLowerCase() !== app.username.trim().toLowerCase()) {
    addSafeField(embed, budget, "Submitted Username (differs)", escapeMarkdownAndLinks(app.discord_username), false);
  }

  addSafeField(embed, budget, "Character Name", app.character_name ? escapeMarkdownAndLinks(app.character_name) : "—", true);
  addSafeField(embed, budget, "Character Age", app.character_age != null ? String(app.character_age) : "—", true);
  addSafeField(embed, budget, "Real Age (OOC)", app.ooc_age != null ? String(app.ooc_age) : "—", true);

  addSafeField(embed, budget, "Recruiter / Referrer", app.recruiter ? escapeMarkdownAndLinks(app.recruiter) : "—", true);
  addSafeField(embed, budget, "Server Experience", app.server_experience ? escapeMarkdownAndLinks(app.server_experience) : "—", true);

  addSafeField(embed, budget, "Previous Experience", app.faction_experience ? escapeMarkdownAndLinks(app.faction_experience) : "—", false);
  addSafeField(embed, budget, "Why They Want to Join", app.application_reason ? escapeMarkdownAndLinks(app.application_reason) : "—", false);
  addSafeField(embed, budget, "Character Suitability", app.character_suitability ? escapeMarkdownAndLinks(app.character_suitability) : "—", false);
  addSafeField(embed, budget, "Signature", app.signature ? escapeMarkdownAndLinks(app.signature) : "—", false);

  const agreementText = app.agreement_accepted
    ? `Accepted (${formatAgreementVersion(app.agreement_version)}) • ${formatDiscordTimestamp(app.agreement_timestamp, "f")} (${formatDiscordTimestamp(app.agreement_timestamp, "R")})`
    : "⚠️ Agreement Pending (not yet accepted)";
  addSafeField(embed, budget, "CK Agreement", agreementText, false);

  if (app.status === "REJECTED" && app.rejection_reason) {
    addSafeField(embed, budget, "Rejection Reason", escapeMarkdownAndLinks(app.rejection_reason), false);
  }
  if (app.reviewed_by) {
    const reviewer =
      app.reviewed_by === "system" || app.reviewed_by.startsWith("system:") ? "System" : `<@${app.reviewed_by}>`;
    addSafeField(embed, budget, "Reviewed By", reviewer, true);
  }
  if (app.assigned_role_id) {
    addSafeField(embed, budget, "Assigned Role", `<@&${app.assigned_role_id}>`, true);
  }
  if (app.status === "CK" && app.ck_reason) {
    addSafeField(embed, budget, "CK Reason", escapeMarkdownAndLinks(app.ck_reason), false);
  }
  if (app.ck_by) {
    addSafeField(embed, budget, "CK'd By", `<@${app.ck_by}>`, true);
  }
  if (extApp.deleted_at) {
    addSafeField(embed, budget, "Anonymized", formatDiscordTimestamp(extApp.deleted_at, "f"), true);
  }

  // Reclaim unused footer reservation before writing the final footer.
  budget.used = Math.max(0, budget.used - reservedFooter);
  applySafeFooter(embed, budget, baseFooter);
  safeSetTimestamp(embed, extApp.submitted_at ?? app.created_at);
  return embed;
}

export function buildLogEmbed(title: string, fields: Record<string, string>, color: number = COLORS.info): EmbedBuilder {
  const safeTitle = truncateSafe(title.trim() || "Log Event", EMBED_LIMITS.title);
  const budget: EmbedBudget = {
    used: safeTitle.length,
    fieldsAdded: 0,
    truncated: false,
  };

  const embed = new EmbedBuilder().setColor(color).setTitle(safeTitle).setTimestamp(new Date());

  for (const [name, rawValue] of Object.entries(fields)) {
    const safeVal = rawValue && rawValue.length > 0 ? rawValue : "—";
    const inline = safeVal.length < 30 && !safeVal.includes("\n");
    addSafeField(embed, budget, name, safeVal, inline);
  }

  if (budget.truncated) {
    applySafeFooter(embed, budget, TRUNCATION_FOOTER_NOTE, false);
  }

  return embed;
}
