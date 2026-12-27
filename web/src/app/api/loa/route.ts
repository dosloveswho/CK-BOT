import { isMissingTableError } from "@/lib/audit";
import { applyRefreshedSessionCookie, requireAuth, requireGuildMember } from "@/lib/auth";
import {
  assertSameOrigin,
  enforceRateLimit,
  getClientIp,
  HttpError,
  jsonError,
  jsonOk,
  parseJsonBody,
} from "@/lib/security";
import { getSupabaseAdmin, isUniqueViolation } from "@/lib/supabase";
import type { LoaMeResponse, LoaRequestRow } from "@/lib/types";
import { createLoaRequestSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const session = await requireAuth(request);
    const supabase = getSupabaseAdmin();

    const { data, error } = await supabase
      .from("loa_requests")
      .select("id,user_id,username,start_date,end_date,reason,status,reviewed_by,reviewed_by_username,review_note,reviewed_at,created_at,updated_at")
      .eq("user_id", session.userId)
      .order("created_at", { ascending: false })
      .limit(50);

    if (error) {
      if (isMissingTableError(error)) {
        return jsonOk<LoaMeResponse>({
          isGuildMember: session.isGuildMember,
          active: null,
          past: [],
        });
      }
      throw new Error(`LOA_ME_FETCH_FAILED:${error.code ?? "unknown"}`);
    }

    const rows = (data ?? []) as LoaRequestRow[];
    const active = rows.find((r) => r.status === "PENDING" || r.status === "APPROVED") ?? null;
    const past = rows.filter((r) => r.id !== active?.id);

    return jsonOk<LoaMeResponse>({
      isGuildMember: session.isGuildMember,
      active,
      past,
    });
  } catch (err) {
    return jsonError(err, "Failed to load leave of absence requests.");
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const ip = getClientIp(request);
    enforceRateLimit(`loa-ip:${ip}`, 10, 60_000);

    const { session, refreshed } = await requireGuildMember(request, { forceRefresh: true });
    enforceRateLimit(`loa-user:${session.userId}`, 5, 60_000);

    const input = await parseJsonBody(request, createLoaRequestSchema, 8_192);
    const supabase = getSupabaseAdmin();

    const { data, error } = await supabase
      .from("loa_requests")
      .insert({
        user_id: session.userId,
        username: session.username,
        start_date: input.startDate,
        end_date: input.endDate,
        reason: input.reason,
        status: "PENDING",
      })
      .select("id,user_id,username,start_date,end_date,reason,status,reviewed_by,reviewed_by_username,review_note,reviewed_at,created_at,updated_at")
      .single();

    if (error) {
      if (isMissingTableError(error)) {
        throw new HttpError(503, "MIGRATION_REQUIRED", "Leave of absence is unavailable until migration 007 is applied.");
      }
      if (isUniqueViolation(error)) {
        throw new HttpError(
          409,
          "ACTIVE_LOA_EXISTS",
          "You already have a pending or approved leave of absence. Cancel it before submitting a new one.",
        );
      }
      throw new Error(`LOA_CREATE_FAILED:${error.code ?? "unknown"}`);
    }

    const response = jsonOk<{ request: LoaRequestRow }>({ request: data as LoaRequestRow }, 201);
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to submit leave of absence request.");
  }
}
