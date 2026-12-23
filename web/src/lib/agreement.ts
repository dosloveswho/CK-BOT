export interface AgreementClause {
  number: number;
  title: string;
  body: string;
  mandatory?: boolean;
  highlighted?: boolean;
}

/**
 * Exact 6-clause Character Kill (CK) Agreement synced with `src/utils/embeds.ts`.
 * Clause 5 (mandatory CK upon leaving for any reason) is explicitly flagged.
 */
export const CK_AGREEMENT_TITLE = "Character Kill (CK) Agreement";

export const CK_AGREEMENT_INTRO =
  "All information, discussions, plans, identities, and internal activities shared within this fictional roleplay faction are confidential within the server's roleplay setting.";

export const CK_AGREEMENT_LEAD_IN = "By joining, you acknowledge and agree to the following:";

export const CK_AGREEMENT_CLAUSES: readonly AgreementClause[] = [
  {
    number: 1,
    title: "Information Leaks",
    body: "Deliberately leaking confidential faction information to outsiders or unauthorized players may result in disciplinary action.",
  },
  {
    number: 2,
    title: "Character Kill",
    body: "If found responsible for intentionally leaking sensitive in-character information, your character may face a permanent Character Kill (CK), subject to server rules and staff approval.",
  },
  {
    number: 3,
    title: "Evidence and Investigation",
    body: "Any allegation must be supported by sufficient evidence and reviewed by appropriate server staff.",
  },
  {
    number: 4,
    title: "Roleplay Boundaries",
    body: "This agreement applies exclusively to fictional character actions and in-game consequences. It never authorizes real-life threats, harassment, or retaliation.",
  },
  {
    number: 5,
    title: "Leaving the Faction (Mandatory CK)",
    body: "If your character leaves the faction for any reason — on good terms or bad terms — your character is subject to a mandatory Character Kill (CK), consistent with server rules and staff approval.",
    mandatory: true,
    highlighted: true,
  },
  {
    number: 6,
    title: "Acknowledgment",
    body: "You understand these consequences and voluntarily accept these roleplay conditions.",
  },
] as const;

export const CK_AGREEMENT_ACKNOWLEDGMENT =
  "Check the box and type your exact Character Name below only if you have read, understood, and accepted all six clauses above.";

export const CK_AGREEMENT_DISCORD_NOTE =
  "Applicant Acknowledgment: Accept only if you have read, understood, and accepted all six clauses above.";
