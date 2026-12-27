import { z } from "zod";
import { recordAudit } from "@/lib/audit";
import { applyRefreshedSessionCookie, requireStaff } from "@/lib/auth";
import { SNOWFLAKE_RE } from "@/lib/env";
import {
  assertSameOrigin,
  enforceRateLimit,
  HttpError,
  jsonError,
  jsonOk,
  parseJsonBody,
} from "@/lib/security";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { BlacklistRow } from "@/lib/types";

export const dynamic = "force-dynamic";

const addBlacklistSchema = z
  .object({
    userId: z
      .string()
      .nullable()
      .optional()
      .transform((v) => (v && v.trim().length > 0 ? v.trim() : null))
      .refine((v) => v === null || SNOWFLAKE_RE.test(v), "Invalid Discord user ID."),
    characterName: z
      .string()
      .nullable()
      .optional()
      .transform((v) => (v && v.trim().length > 0 ? v.trim().slice(0, 64) : null)),
    reason: z.string().trim().min(1, "Reason is required.").max(500),
    expiresAt: z
      .string()
      .nullable()
      .optional()
      .transform((v) => {
        if (!v || !v.trim()) return null;
        const ms = Date.parse(v);
        return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
      }),
  })
  .refine((d) => Boolean(d.userId || d.characterName), {
    message: "Provide a Discord user ID, a character name, or both.",
  });

export async function GET(request: Request) {
  try {
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: false });
    const supabase = getSupabaseAdmin();

    const { data, error } = await supabase
      .from("blacklist")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(200);

    if (error) {
      throw new Error(`BLACKLIST_LIST_FAILED:${error.code ?? "unknown"}`);
    }

    const response = jsonOk({ items: (data ?? []) as BlacklistRow[] });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to load blacklist.");
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: true });
    enforceRateLimit(`staff-blacklist:${session.userId}`, 20, 60_000);

    const input = await parseJsonBody(request, addBlacklistSchema, 4_096);
    if (input.expiresAt && Date.parse(input.expiresAt) <= Date.now()) {
      throw new HttpError(400, "INVALID_EXPIRY", "Expiry date must be in the future.");
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("blacklist")
      .insert({
        user_id: input.userId,
        character_name: input.characterName,
        reason: input.reason,
        expires_at: input.expiresAt,
        added_by: session.userId,
        added_by_username: session.username,
      })
      .select("*")
      .single();

    if (error) {
      throw new Error(`BLACKLIST_INSERT_FAILED:${error.code ?? "unknown"}`);
    }

    await recordAudit({
      actorId: session.userId,
      actorUsername: session.username,
      action: "BLACKLIST_ADD",
      targetUserId: input.userId,
      targetLabel: input.characterName ?? input.userId,
      details: {
        blacklistId: (data as BlacklistRow).id,
        reason: input.reason.slice(0, 200),
        expiresAt: input.expiresAt,
      },
    });

    const response = jsonOk({ item: data as BlacklistRow }, 201);
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to add blacklist entry.");
  }
}
