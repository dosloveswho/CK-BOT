import { DRAFT_COLUMNS } from "@/lib/applications";
import { requireAuth } from "@/lib/auth";
import {
  assertSameOrigin,
  enforceRateLimit,
  jsonError,
  jsonOk,
  parseJsonBody,
} from "@/lib/security";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { ApplicationDraftResponse, ApplicationDraftRow } from "@/lib/types";
import { draftApplicationSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;

export async function GET(request: Request) {
  try {
    const session = await requireAuth(request);
    const supabase = getSupabaseAdmin();
    const nowIso = new Date().toISOString();

    const { data, error } = await supabase
      .from("application_drafts")
      .select(DRAFT_COLUMNS)
      .eq("user_id", session.userId)
      .gt("expires_at", nowIso)
      .maybeSingle();

    if (error) {
      throw new Error(`DRAFT_GET_FAILED:${error.code ?? "unknown"}`);
    }

    return jsonOk<ApplicationDraftResponse>({
      draft: (data as ApplicationDraftRow | null) ?? null,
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

    const parsed = await parseJsonBody(request, draftApplicationSchema, 16_384);
    const supabase = getSupabaseAdmin();
    const expiresAt = new Date(Date.now() + DRAFT_TTL_MS).toISOString();

    const { data, error } = await supabase
      .from("application_drafts")
      .upsert(
        {
          user_id: session.userId,
          username: session.username,
          character_name: parsed.characterName ?? "",
          character_age: parsed.characterAge ?? null,
          ooc_age: parsed.oocAge ?? null,
          faction_experience: parsed.factionExperience ?? "",
          expires_at: expiresAt,
        },
        { onConflict: "user_id" },
      )
      .select(DRAFT_COLUMNS)
      .single();

    if (error) {
      throw new Error(`DRAFT_UPSERT_FAILED:${error.code ?? "unknown"}`);
    }

    return jsonOk<ApplicationDraftResponse>({
      draft: data as ApplicationDraftRow,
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
