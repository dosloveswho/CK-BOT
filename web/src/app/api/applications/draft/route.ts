import { DRAFT_COLUMNS } from "@/lib/applications";
import { requireAuth } from "@/lib/auth";
import {
  assertSameOrigin,
  enforceRateLimit,
  jsonError,
  jsonOk,
  parseJsonBody,
} from "@/lib/security";
import { getPgErrorCode, getSupabaseAdmin } from "@/lib/supabase";
import type { ApplicationDraftResponse, ApplicationDraftRow } from "@/lib/types";
import { draftApplicationSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
const EXTENDED_DRAFT_COLUMNS =
  `${DRAFT_COLUMNS},application_reason,recruiter,server_experience,character_suitability`;

function isMissingColumnError(error: unknown): boolean {
  const code = getPgErrorCode(error);
  return code === "42703" || code === "PGRST204";
}

export async function GET(request: Request) {
  try {
    const session = await requireAuth(request);
    const supabase = getSupabaseAdmin();
    const nowIso = new Date().toISOString();

    let result = await supabase
      .from("application_drafts")
      .select(EXTENDED_DRAFT_COLUMNS)
      .eq("user_id", session.userId)
      .gt("expires_at", nowIso)
      .maybeSingle();

    // Graceful fallback before Migration 006 adds the 4 extended draft columns.
    if (result.error && isMissingColumnError(result.error)) {
      result = await supabase
        .from("application_drafts")
        .select(DRAFT_COLUMNS)
        .eq("user_id", session.userId)
        .gt("expires_at", nowIso)
        .maybeSingle();
    }

    if (result.error) {
      throw new Error(`DRAFT_GET_FAILED:${result.error.code ?? "unknown"}`);
    }

    return jsonOk<ApplicationDraftResponse>({
      draft: (result.data as unknown as ApplicationDraftRow | null) ?? null,
    });
  } catch (err) {
    return jsonError(err, "Failed to load draft.");
  }
}

export async function PUT(request: Request) {
  try {
    assertSameOrigin(request);
    const session = await requireAuth(request);
    enforceRateLimit(`draft-put:${session.userId}`, 30, 60_000);

    const parsed = await parseJsonBody(request, draftApplicationSchema, 24_576);
    const supabase = getSupabaseAdmin();
    const expiresAt = new Date(Date.now() + DRAFT_TTL_MS).toISOString();

    const basePayload = {
      user_id: session.userId,
      username: session.username,
      character_name: parsed.characterName ?? "",
      character_age: parsed.characterAge ?? null,
      ooc_age: parsed.oocAge ?? null,
      faction_experience: parsed.factionExperience ?? "",
      expires_at: expiresAt,
    };

    const extendedPayload = {
      ...basePayload,
      ...(parsed.applicationReason !== undefined ? { application_reason: parsed.applicationReason } : {}),
      ...(parsed.recruiter !== undefined ? { recruiter: parsed.recruiter } : {}),
      ...(parsed.serverExperience !== undefined ? { server_experience: parsed.serverExperience } : {}),
      ...(parsed.characterSuitability !== undefined
        ? { character_suitability: parsed.characterSuitability }
        : {}),
    };

    let result = await supabase
      .from("application_drafts")
      .upsert(extendedPayload, { onConflict: "user_id" })
      .select(EXTENDED_DRAFT_COLUMNS)
      .single();

    // Graceful fallback before Migration 006 adds the 4 extended draft columns.
    if (result.error && isMissingColumnError(result.error)) {
      result = await supabase
        .from("application_drafts")
        .upsert(basePayload, { onConflict: "user_id" })
        .select(DRAFT_COLUMNS)
        .single();
    }

    if (result.error) {
      throw new Error(`DRAFT_UPSERT_FAILED:${result.error.code ?? "unknown"}`);
    }

    return jsonOk<ApplicationDraftResponse>({
      draft: result.data as unknown as ApplicationDraftRow,
    });
  } catch (err) {
    return jsonError(err, "Failed to save draft.");
  }
}

export async function DELETE(request: Request) {
  try {
    assertSameOrigin(request);
    const session = await requireAuth(request);
    enforceRateLimit(`draft-delete:${session.userId}`, 20, 60_000);

    const supabase = getSupabaseAdmin();
    const { error } = await supabase
      .from("application_drafts")
      .delete()
      .eq("user_id", session.userId);

    if (error) {
      throw new Error(`DRAFT_DELETE_FAILED:${error.code ?? "unknown"}`);
    }

    return jsonOk({ ok: true });
  } catch (err) {
    return jsonError(err, "Failed to clear draft.");
  }
}
