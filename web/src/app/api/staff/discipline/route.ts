import { z } from "zod";
import { recordAudit } from "@/lib/audit";
import { applyRefreshedSessionCookie, requireStaff } from "@/lib/auth";
import { SNOWFLAKE_RE, snowflakeSchema } from "@/lib/env";
import {
  assertSameOrigin,
  enforceRateLimit,
  HttpError,
  jsonError,
  jsonOk,
  parseJsonBody,
} from "@/lib/security";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { MemberRecordRow } from "@/lib/types";

export const dynamic = "force-dynamic";

const createRecordSchema = z.object({
  userId: snowflakeSchema,
  recordType: z.enum(["STRIKE", "WARNING", "COMMENDATION"]),
  reason: z.string().trim().min(1, "Enter a reason.").max(500, "Reason must be 500 characters or fewer."),
  expiresAt: z
    .string()
    .nullable()
    .optional()
    .transform((v) => {
      if (!v || !v.trim()) return null;
      return v.trim();
    }),
  sendDm: z.boolean().optional().default(false),
});

export async function GET(request: Request) {
  try {
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: false });
    const url = new URL(request.url);
    const userId = url.searchParams.get("userId")?.trim() || "";

    if (userId && !SNOWFLAKE_RE.test(userId)) {
      throw new HttpError(400, "INVALID_USER_ID", "Invalid Discord user ID.");
    }

    const supabase = getSupabaseAdmin();
    let query = supabase
      .from("member_records")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(100);

    if (userId) {
      query = query.eq("user_id", userId);
    }

    const { data, error } = await query;
    if (error) {
      throw new Error(`DISCIPLINE_LIST_FAILED:${error.code ?? "unknown"}`);
    }

    const response = jsonOk({ records: (data ?? []) as MemberRecordRow[] });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to load member records.");
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: true });
    enforceRateLimit(`staff-discipline:${session.userId}`, 30, 60_000);

    const input = await parseJsonBody(request, createRecordSchema, 8_192);
    let expiresAtIso: string | null = null;
    if (input.expiresAt) {
      const parsedDate = new Date(input.expiresAt);
      if (Number.isNaN(parsedDate.getTime())) {
        throw new HttpError(400, "INVALID_EXPIRY", "Expiry date is invalid.");
      }
      if (parsedDate.getTime() <= Date.now()) {
        throw new HttpError(400, "INVALID_EXPIRY", "Expiry date must be in the future.");
      }
      expiresAtIso = parsedDate.toISOString();
    }

    const supabase = getSupabaseAdmin();
    const { data: member } = await supabase
      .from("guild_members_cache")
      .select("username")
      .eq("user_id", input.userId)
      .maybeSingle();

    const username =
      typeof member?.username === "string" && member.username.trim().length > 0
        ? member.username.trim()
        : input.userId;

    const { data: record, error } = await supabase
      .from("member_records")
      .insert({
        user_id: input.userId,
        username,
        record_type: input.recordType,
        reason: input.reason,
        expires_at: expiresAtIso,
        issued_by: session.userId,
        issued_by_username: session.username,
      })
      .select("*")
      .single();

    if (error || !record) {
      throw new Error(`DISCIPLINE_CREATE_FAILED:${error?.code ?? "unknown"}`);
    }

    let jobId: string | null = null;
    if (input.sendDm) {
      const { data: job, error: jobErr } = await supabase
        .from("bot_jobs")
        .insert({
          application_id: null,
          role_request_id: null,
          job_type: "DISCIPLINE_DM",
          status: "PENDING",
          requested_by: session.userId,
          payload: {
            user_id: input.userId,
            record_id: (record as MemberRecordRow).id,
            record_type: input.recordType,
            reason: input.reason,
            staff_id: session.userId,
            staff_username: session.username,
            send_dm: true,
          },
        })
        .select("id")
        .single();

      if (jobErr) {
        throw new Error(`DISCIPLINE_DM_JOB_FAILED:${jobErr.code ?? "unknown"}`);
      }
      jobId = (job?.id as string | undefined) ?? null;
    }

    await recordAudit({
      actorId: session.userId,
      actorUsername: session.username,
      action: `MEMBER_${input.recordType}`,
      targetUserId: input.userId,
      targetLabel: username,
      details: {
        recordId: (record as MemberRecordRow).id,
        reason: input.reason.slice(0, 200),
        sendDm: input.sendDm,
      },
    });

    const response = jsonOk({ ok: true, record: record as MemberRecordRow, jobId }, 201);
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to issue member record.");
  }
}
