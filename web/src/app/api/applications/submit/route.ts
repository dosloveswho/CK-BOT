import { toApplicantApplicationView } from "@/lib/applications";
import { applyRefreshedSessionCookie, requireGuildMember } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import {
  assertSameOrigin,
  enforceRateLimit,
  getClientIp,
  HttpError,
  jsonError,
  jsonOk,
  parseJsonBody,
} from "@/lib/security";
import {
  getSupabaseAdmin,
  isCheckViolation,
  isUniqueViolation,
} from "@/lib/supabase";
import type { ApplicationRow, SubmitApplicationResponse } from "@/lib/types";
import { submitApplicationSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);

    const ip = getClientIp(request);
    enforceRateLimit(`submit-ip:${ip}`, 10, 60_000);

    const { session, refreshed } = await requireGuildMember(request, { forceRefresh: true });
    enforceRateLimit(`submit-user:${session.userId}`, 5, 60_000);

    const input = await parseJsonBody(request, submitApplicationSchema, 32_768);
    const env = getEnv();
    const supabase = getSupabaseAdmin();

    const { data, error } = await supabase.rpc("submit_web_application", {
      p_user_id: session.userId,
      p_username: session.username,
      p_character_name: input.characterName,
      p_character_age: input.characterAge,
      p_ooc_age: input.oocAge,
      p_faction_experience: input.factionExperience,
      p_application_reason: input.applicationReason,
      p_recruiter: input.recruiter,
      p_server_experience: input.serverExperience,
      p_character_suitability: input.characterSuitability,
      p_signature: input.signature,
      p_agreement_version: env.AGREEMENT_VERSION,
    });

    if (error) {
      if (isUniqueViolation(error)) {
        throw new HttpError(
          409,
          "ACTIVE_APPLICATION_EXISTS",
          "You already have a pending application. Please wait for staff review before submitting another.",
        );
      }
      if (isCheckViolation(error)) {
        throw new HttpError(
          400,
          "CONSTRAINT_VIOLATION",
          "One or more application fields failed validation.",
        );
      }
      throw new Error(`SUBMIT_APP_RPC_FAILED:${error.code ?? "unknown"}`);
    }

    const row = (Array.isArray(data) ? data[0] : data) as ApplicationRow | null | undefined;
    if (!row || !row.id) {
      throw new Error("SUBMIT_APP_EMPTY_RESULT");
    }

    const response = jsonOk<SubmitApplicationResponse>(
      { application: toApplicantApplicationView(row) },
      201,
    );
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to submit application.");
  }
}
