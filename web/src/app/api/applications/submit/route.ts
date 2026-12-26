import { toApplicantApplicationView } from "@/lib/applications";
import { applyRefreshedSessionCookie, requireGuildMember } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { getPortalSettings } from "@/lib/settings";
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
    const settings = await getPortalSettings();

    if (!settings.recruitment_open) {
      throw new HttpError(403, "RECRUITMENT_CLOSED", settings.recruitment_closed_message);
    }

    const nowMs = Date.now();
    const [userBlacklistRes, charBlacklistRes, recentDecisionRes] = await Promise.all([
      supabase.from("blacklist").select("reason,expires_at").eq("user_id", session.userId).limit(5),
      supabase
        .from("blacklist")
        .select("reason,expires_at,character_name")
        .ilike("character_name", input.characterName.trim())
        .limit(5),
      supabase
        .from("applications")
        .select("status,reviewed_at,ck_at")
        .eq("user_id", session.userId)
        .in("status", ["REJECTED", "CK"])
        .is("deleted_at", null)
        .order("updated_at", { ascending: false })
        .limit(10),
    ]);

    const activeUserBlock = ((userBlacklistRes.data ?? []) as Array<{ reason: string; expires_at: string | null }>).find(
      (b) => !b.expires_at || Date.parse(b.expires_at) > nowMs,
    );
    if (activeUserBlock) {
      throw new HttpError(403, "BLACKLISTED", `Your account is currently blocked from applying: ${activeUserBlock.reason}`);
    }

    const activeCharBlock = ((charBlacklistRes.data ?? []) as Array<{ reason: string; expires_at: string | null }>).find(
      (b) => !b.expires_at || Date.parse(b.expires_at) > nowMs,
    );
    if (activeCharBlock) {
      throw new HttpError(403, "CHARACTER_BLACKLISTED", `That character name is blacklisted: ${activeCharBlock.reason}`);
    }

    for (const row of (recentDecisionRes.data ?? []) as Array<{ status: string; reviewed_at: string | null; ck_at: string | null }>) {
      if (row.status === "REJECTED" && row.reviewed_at && settings.reject_cooldown_days > 0) {
        const until = Date.parse(row.reviewed_at) + settings.reject_cooldown_days * 86_400_000;
        if (until > nowMs) {
          throw new HttpError(403, "REAPPLY_COOLDOWN", `You are on reapply cooldown until ${new Date(until).toLocaleDateString("en-US")}.`);
        }
      }
      if (row.status === "CK" && row.ck_at && settings.ck_cooldown_days > 0) {
        const until = Date.parse(row.ck_at) + settings.ck_cooldown_days * 86_400_000;
        if (until > nowMs) {
          throw new HttpError(403, "REAPPLY_COOLDOWN", `You are on CK reapply cooldown until ${new Date(until).toLocaleDateString("en-US")}.`);
        }
      }
    }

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
