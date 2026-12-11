import { EmbedBuilder } from "discord.js";
import { ApplicationRow } from "../types";

export const COLORS = {
  primary: 0x2b2d31,
  pending: 0xf5a623,
  approved: 0x43b581,
  rejected: 0xed4245,
  declined: 0x747f8d,
  info: 0x5865f2,
  ck: 0x992d22,
} as const;

export function buildPanelEmbed(): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(COLORS.primary)
    .setTitle("FACTION MEMBERSHIP APPLICATION")
    .setDescription(
      [
        "Welcome to the faction membership application center.",
        "",
        "Before proceeding, applicants are required to carefully read and understand the Character Kill (CK) Agreement.",
        "",
        "By submitting an application, you acknowledge the faction's confidentiality policies and the possible in-character consequences of intentionally leaking confidential faction information.",
        "",
        "Make sure you understand the agreement before continuing.",
      ].join("\n"),
    );
}

export function buildCkAgreementEmbed(version: string): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(COLORS.info)
    .setTitle("CHARACTER KILL (CK) AGREEMENT")
    .setDescription(
      [
        "I understand that all information, discussions, plans, identities, and internal activities shared within this fictional roleplay faction are considered confidential within the server's roleplay setting.",
        "",
        "By joining, I acknowledge and agree to the following:",
        "",
        "**1. Information Leaks** — Deliberately leaking confidential faction information to outsiders or unauthorized players may result in disciplinary action.",
        "**2. Character Kill** — If I am found responsible for intentionally leaking sensitive in-character information, my character may be subjected to a permanent Character Kill (CK), subject to server rules and staff approval.",
        "**3. Evidence and Investigation** — Any allegation must be supported by sufficient evidence and reviewed by the appropriate server staff.",
        "**4. Roleplay Boundaries** — This agreement applies exclusively to fictional character actions and in-game consequences. It does not authorize real-life threats, harassment, or retaliation.",
        "**5. Leaving the Faction** — If my character leaves the faction for any reason, whether on good terms or bad terms, my character is subject to a mandatory Character Kill (CK), consistent with server rules and staff approval.",
        "**6. Acknowledgment** — I understand the consequences and voluntarily accept these roleplay conditions.",
        "",
        "**APPLICANT ACKNOWLEDGMENT**",
        "By submitting this application, I confirm that I have read, understood, and agreed to the terms stated above.",
      ].join("\n"),
    )
    .setFooter({ text: `Agreement version ${version}` });
}

export function statusColor(status: ApplicationRow["status"]): number {
  switch (status) {
    case "APPROVED":
      return COLORS.approved;
    case "REJECTED":
      return COLORS.rejected;
    case "DECLINED":
      return COLORS.declined;
    case "CK":
      return COLORS.ck;
    default:
      return COLORS.pending;
  }
}

export function buildApplicationSummaryEmbed(app: ApplicationRow): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setColor(statusColor(app.status))
    .setTitle("Faction Membership Application")
    .addFields(
      { name: "Applicant", value: `<@${app.user_id}> (${app.username})`, inline: true },
      { name: "Applicant Discord ID", value: app.user_id, inline: true },
      { name: "Status", value: app.status, inline: true },
      { name: "Character Name", value: app.character_name || "—", inline: true },
      { name: "Character Age", value: app.character_age?.toString() || "—", inline: true },
      { name: "Real Age (OOC)", value: app.ooc_age?.toString() || "—", inline: true },
      { name: "Previous Experience", value: app.faction_experience || "—" },
      { name: "Why They Want to Join", value: app.application_reason || "—" },
      { name: "Recruiter / Referrer", value: app.recruiter || "—", inline: true },
      { name: "Server Experience", value: app.server_experience || "—", inline: true },
      { name: "Character Suitability", value: app.character_suitability || "—" },
      { name: "Signature", value: app.signature || "—" },
      {
        name: "CK Agreement",
        value: app.agreement_accepted
          ? `Accepted (v${app.agreement_version ?? "?"}) at ${app.agreement_timestamp ?? "unknown time"}`
          : "Not accepted",
      },
    )
    .setFooter({ text: `Application ID: ${app.id}` })
    .setTimestamp(new Date(app.created_at));

  if (app.status === "REJECTED" && app.rejection_reason) {
    embed.addFields({ name: "Rejection Reason", value: app.rejection_reason });
  }
  if (app.reviewed_by) {
    embed.addFields({ name: "Reviewed By", value: `<@${app.reviewed_by}>`, inline: true });
  }
  if (app.assigned_role_id) {
    embed.addFields({ name: "Assigned Role", value: `<@&${app.assigned_role_id}>`, inline: true });
  }
  if (app.status === "CK" && app.ck_reason) {
    embed.addFields({ name: "CK Reason", value: app.ck_reason });
  }
  if (app.ck_by) {
    embed.addFields({ name: "CK'd By", value: `<@${app.ck_by}>`, inline: true });
  }
  return embed;
}

export function buildLogEmbed(title: string, fields: Record<string, string>, color: number = COLORS.info): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle(title)
    .setTimestamp(new Date());
  for (const [name, value] of Object.entries(fields)) {
    embed.addFields({ name, value: value || "—", inline: value.length < 30 });
  }
  return embed;
}
