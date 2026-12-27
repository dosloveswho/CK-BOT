import { z } from "zod";
import { snowflakeSchema } from "./env";
import type { ApplicationStatusFilter } from "./types";

// ANSI escape sequences (CSI and single-character escapes).
// eslint-disable-next-line no-control-regex
const ANSI_ESCAPE_RE = /\x1b(?:\[[0-9;?]*[ -/]*[@-~]|[@-Z\\-_])/g;

// C0/C1 control chars (preserving \n and \t for multiline inputs) plus
// zero-width, bidi override/isolate, and BOM formatting characters.
// eslint-disable-next-line no-control-regex
const INVISIBLE_AND_CONTROL_RE =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;

export const APPLICATION_FIELD_LIMITS = {
  characterName: { min: 1, max: 32 },
  characterAge: { min: 18, max: 99 },
  oocAge: { min: 16, max: 99 },
  factionExperience: { min: 4, max: 1000 },
  applicationReason: { min: 15, max: 1000 },
  recruiter: { min: 2, max: 200 },
  serverExperience: { min: 2, max: 200 },
  characterSuitability: { min: 15, max: 1000 },
  reason: { min: 1, max: 500 },
  noteBody: { min: 1, max: 2000 },
} as const;

export interface NormalizeInputOptions {
  allowNewlines?: boolean;
}

/**
 * Strips ANSI, control, bidi, and zero-width characters, normalizes line endings,
 * and trims whitespace.
 */
export function normalizeInput(input: string, options: NormalizeInputOptions = {}): string {
  const { allowNewlines = true } = options;
  let cleaned = input.replace(ANSI_ESCAPE_RE, "").replace(INVISIBLE_AND_CONTROL_RE, "");

  if (allowNewlines) {
    cleaned = cleaned.replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/\n{4,}/g, "\n\n\n");
  } else {
    cleaned = cleaned.replace(/[\r\n\t]+/g, " ").replace(/ {2,}/g, " ");
  }

  return cleaned.trim();
}

export function sanitizeText(input: string, allowNewlines = true): string {
  return normalizeInput(input, { allowNewlines });
}

export function isBlankOrWhitespace(input: string): boolean {
  return normalizeInput(input, { allowNewlines: false }).length === 0;
}

export function normalizeForCompare(text: string): string {
  return normalizeInput(text, { allowNewlines: false }).replace(/\s+/g, " ").toLowerCase();
}

function normalizedSingleLineString(label: string, min: number, max: number) {
  return z
    .string({ required_error: `${label} is required.` })
    .transform((val) => normalizeInput(val, { allowNewlines: false }))
    .pipe(
      z
        .string()
        .min(min, `${label} must be at least ${min} character${min === 1 ? "" : "s"}.`)
        .max(max, `${label} must be at most ${max} characters.`),
    );
}

function normalizedMultilineString(label: string, min: number, max: number) {
  return z
    .string({ required_error: `${label} is required.` })
    .transform((val) => normalizeInput(val, { allowNewlines: true }))
    .pipe(
      z
        .string()
        .min(min, `${label} must be at least ${min} character${min === 1 ? "" : "s"}.`)
        .max(max, `${label} must be at most ${max} characters.`),
    );
}

function strictAgeSchema(label: string, min: number, max: number) {
  return z.preprocess(
    (val) => {
      if (typeof val === "string") {
        const cleaned = normalizeInput(val, { allowNewlines: false });
        if (!/^\d+$/.test(cleaned)) return Number.NaN;
        return Number(cleaned);
      }
      return val;
    },
    z
      .number({ invalid_type_error: `${label} must be a whole number.` })
      .int(`${label} must be a whole number.`)
      .min(min, `${label} must be between ${min} and ${max}.`)
      .max(max, `${label} must be between ${min} and ${max}.`),
  );
}

function lenientDraftAgeSchema(min: number, max: number) {
  return z.preprocess((val) => {
    if (val === undefined || val === null) return null;
    if (typeof val === "string") {
      const cleaned = normalizeInput(val, { allowNewlines: false });
      if (cleaned.length === 0) return null;
      if (!/^\d+$/.test(cleaned)) return null;
      const num = Number(cleaned);
      if (!Number.isSafeInteger(num) || num < min || num > max) return null;
      return num;
    }
    if (typeof val === "number") {
      if (!Number.isSafeInteger(val) || val < min || val > max) return null;
      return val;
    }
    return null;
  }, z.number().int().min(min).max(max).nullable());
}

export const submitApplicationSchema = z
  .object({
    characterName: normalizedSingleLineString(
      "Character Name",
      APPLICATION_FIELD_LIMITS.characterName.min,
      APPLICATION_FIELD_LIMITS.characterName.max,
    ),
    characterAge: strictAgeSchema(
      "Character Age (IC)",
      APPLICATION_FIELD_LIMITS.characterAge.min,
      APPLICATION_FIELD_LIMITS.characterAge.max,
    ),
    oocAge: strictAgeSchema(
      "Real Age (OOC)",
      APPLICATION_FIELD_LIMITS.oocAge.min,
      APPLICATION_FIELD_LIMITS.oocAge.max,
    ),
    factionExperience: normalizedMultilineString(
      "Previous Faction/Gang Experience",
      APPLICATION_FIELD_LIMITS.factionExperience.min,
      APPLICATION_FIELD_LIMITS.factionExperience.max,
    ),
    applicationReason: normalizedMultilineString(
      "Why do you want to join",
      APPLICATION_FIELD_LIMITS.applicationReason.min,
      APPLICATION_FIELD_LIMITS.applicationReason.max,
    ),
    recruiter: normalizedSingleLineString(
      "Recruiter / Referrer",
      APPLICATION_FIELD_LIMITS.recruiter.min,
      APPLICATION_FIELD_LIMITS.recruiter.max,
    ),
    serverExperience: normalizedSingleLineString(
      "Server Experience",
      APPLICATION_FIELD_LIMITS.serverExperience.min,
      APPLICATION_FIELD_LIMITS.serverExperience.max,
    ),
    characterSuitability: normalizedMultilineString(
      "Character Suitability",
      APPLICATION_FIELD_LIMITS.characterSuitability.min,
      APPLICATION_FIELD_LIMITS.characterSuitability.max,
    ),
    signature: normalizedSingleLineString(
      "Signature",
      APPLICATION_FIELD_LIMITS.characterName.min,
      APPLICATION_FIELD_LIMITS.characterName.max,
    ),
    agreementAccepted: z.literal(true, {
      errorMap: () => ({
        message: "You must accept the Character Kill (CK) Agreement before submitting.",
      }),
    }),
  })
  .superRefine((data, ctx) => {
    if (normalizeForCompare(data.signature) !== normalizeForCompare(data.characterName)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["signature"],
        message: "Signature must match your Character Name.",
      });
    }
  });

export const draftApplicationSchema = z.object({
  characterName: z
    .string()
    .nullable()
    .optional()
    .transform((val) =>
      val ? normalizeInput(val, { allowNewlines: false }).slice(0, APPLICATION_FIELD_LIMITS.characterName.max) : "",
    ),
  characterAge: lenientDraftAgeSchema(
    APPLICATION_FIELD_LIMITS.characterAge.min,
    APPLICATION_FIELD_LIMITS.characterAge.max,
  ).optional(),
  oocAge: lenientDraftAgeSchema(
    APPLICATION_FIELD_LIMITS.oocAge.min,
    APPLICATION_FIELD_LIMITS.oocAge.max,
  ).optional(),
  factionExperience: z
    .string()
    .nullable()
    .optional()
    .transform((val) =>
      val ? normalizeInput(val, { allowNewlines: true }).slice(0, APPLICATION_FIELD_LIMITS.factionExperience.max) : "",
    ),
  applicationReason: z
    .string()
    .nullable()
    .optional()
    .transform((val) =>
      val === undefined
        ? undefined
        : val
          ? normalizeInput(val, { allowNewlines: true }).slice(0, APPLICATION_FIELD_LIMITS.applicationReason.max)
          : null,
    ),
  recruiter: z
    .string()
    .nullable()
    .optional()
    .transform((val) =>
      val === undefined
        ? undefined
        : val
          ? normalizeInput(val, { allowNewlines: false }).slice(0, APPLICATION_FIELD_LIMITS.recruiter.max)
          : null,
    ),
  serverExperience: z
    .string()
    .nullable()
    .optional()
    .transform((val) =>
      val === undefined
        ? undefined
        : val
          ? normalizeInput(val, { allowNewlines: false }).slice(0, APPLICATION_FIELD_LIMITS.serverExperience.max)
          : null,
    ),
  characterSuitability: z
    .string()
    .nullable()
    .optional()
    .transform((val) =>
      val === undefined
        ? undefined
        : val
          ? normalizeInput(val, { allowNewlines: true }).slice(0, APPLICATION_FIELD_LIMITS.characterSuitability.max)
          : null,
    ),
});

export const approveApplicationSchema = z.object({
  roleId: snowflakeSchema,
});

export const promoteMemberSchema = z.object({
  roleId: snowflakeSchema,
  reason: z
    .string()
    .nullable()
    .optional()
    .transform((val) => {
      if (!val) return null;
      const cleaned = normalizeInput(val, { allowNewlines: true });
      return cleaned.length > 0 ? cleaned : null;
    })
    .refine((val) => val === null || val.length <= 500, "Reason must be at most 500 characters."),
});

export const submitRoleRequestSchema = z.object({
  requestedRoleId: snowflakeSchema,
  reason: normalizedMultilineString("Reason / Proof", 5, 1000),
});

export const approveRoleRequestSchema = z.object({
  roleId: snowflakeSchema.optional(),
  reviewNote: z
    .string()
    .nullable()
    .optional()
    .transform((val) => {
      if (!val) return null;
      const cleaned = normalizeInput(val, { allowNewlines: true });
      return cleaned.length > 0 ? cleaned : null;
    })
    .refine((val) => val === null || val.length <= 500, "Note must be at most 500 characters."),
});

export const rejectRoleRequestSchema = z.object({
  reviewNote: normalizedMultilineString("Reason", 1, 500),
});

export const reasonSchema = z.object({
  reason: normalizedMultilineString(
    "Reason",
    APPLICATION_FIELD_LIMITS.reason.min,
    APPLICATION_FIELD_LIMITS.reason.max,
  ),
});

export const staffNoteSchema = z.object({
  body: normalizedMultilineString(
    "Note",
    APPLICATION_FIELD_LIMITS.noteBody.min,
    APPLICATION_FIELD_LIMITS.noteBody.max,
  ),
});

export const STAFF_STATUS_FILTERS: readonly ApplicationStatusFilter[] = [
  "ALL",
  "PENDING",
  "APPROVED",
  "REJECTED",
  "CK",
  "DECLINED",
  "ORPHANED",
] as const;

export const staffListQuerySchema = z.object({
  status: z.preprocess(
    (val) => (typeof val === "string" && val.trim().length > 0 ? val.trim().toUpperCase() : "ALL"),
    z.enum(["ALL", "PENDING", "APPROVED", "REJECTED", "CK", "DECLINED", "ORPHANED"]),
  ),
  q: z.preprocess(
    (val) => (typeof val === "string" ? normalizeInput(val, { allowNewlines: false }).slice(0, 64) : ""),
    z.string().max(64),
  ),
  page: z.preprocess(
    (val) => {
      if (val === undefined || val === null || val === "") return 1;
      const num = Number(val);
      return Number.isFinite(num) ? Math.floor(num) : 1;
    },
    z.number().int().min(1).max(10_000),
  ),
  pageSize: z.preprocess(
    (val) => {
      if (val === undefined || val === null || val === "") return 20;
      const num = Number(val);
      return Number.isFinite(num) ? Math.floor(num) : 20;
    },
    z.number().int().min(1).max(50),
  ),
});

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidDateString(value: string): boolean {
  if (!DATE_ONLY_RE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export const createLoaRequestSchema = z
  .object({
    startDate: z
      .string({ required_error: "Start date is required." })
      .trim()
      .refine(isValidDateString, "Start date must be a valid YYYY-MM-DD date."),
    endDate: z
      .string({ required_error: "End date is required." })
      .trim()
      .refine(isValidDateString, "End date must be a valid YYYY-MM-DD date."),
    reason: normalizedMultilineString("Reason", 1, 500),
  })
  .superRefine((data, ctx) => {
    const startMs = Date.parse(`${data.startDate}T00:00:00.000Z`);
    const endMs = Date.parse(`${data.endDate}T00:00:00.000Z`);
    const now = new Date();
    const todayUtcMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const minStartMs = todayUtcMs - 86_400_000; // today minus 1 day (timezone tolerance)

    if (startMs < minStartMs) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["startDate"],
        message: "Start date cannot be in the past.",
      });
    }
    if (endMs < startMs) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["endDate"],
        message: "End date must be on or after start date.",
      });
    }
    const spanDays = Math.round((endMs - startMs) / 86_400_000) + 1;
    if (spanDays > 90) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["endDate"],
        message: "Leave of absence cannot exceed 90 days.",
      });
    }
  });

export const loaDecisionNoteSchema = z.object({
  note: z
    .string()
    .nullable()
    .optional()
    .transform((val) => {
      if (!val) return null;
      const cleaned = normalizeInput(val, { allowNewlines: true });
      return cleaned.length > 0 ? cleaned : null;
    })
    .refine((val) => val === null || val.length <= 500, "Note must be at most 500 characters."),
});

export const createAnnouncementSchema = z.object({
  title: normalizedSingleLineString("Title", 1, 120),
  body: normalizedMultilineString("Body", 1, 2000),
  kind: z.enum(["NOTICE", "PROMOTION", "RULE_UPDATE", "OPS"]),
  pinned: z.boolean().optional().default(false),
  postToDiscord: z.boolean().optional().default(false),
});

export const patchAnnouncementSchema = z.object({
  pinned: z.boolean(),
});

export const rulesRemindSchema = z
  .object({
    userIds: z.array(snowflakeSchema).max(200).optional(),
    all: z.boolean().optional(),
  })
  .refine((d) => Boolean(d.all) || (Array.isArray(d.userIds) && d.userIds.length > 0), {
    message: "Provide userIds or set all: true.",
  });
