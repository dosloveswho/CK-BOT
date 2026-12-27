import { isMissingTableError, recordAudit } from "@/lib/audit";
import { applyRefreshedSessionCookie, requireStaff } from "@/lib/auth";
import {
  assertSameOrigin,
  enforceRateLimit,
  HttpError,
  jsonError,
  jsonOk,
  parseJsonBody,
} from "@/lib/security";
import { getPortalSettings } from "@/lib/settings";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { RulesRemindResponse } from "@/lib/types";
import { rulesRemindSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

const REMIND_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const MAX_BATCH = 200;
const PAGE_SIZE = 1000;
const MAX_PAGES = 10;

async function fetchActiveMemberIdsPaged(supabase: ReturnType<typeof getSupabaseAdmin>): Promise<Set<string>> {
  const memberSet = new Set<string>();
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const from = page * PAGE_SIZE;
    const res = await supabase
      .from("guild_members_cache")
      .select("user_id")
      .not("highest_role_id", "is", null)
      .order("user_id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);

    if (res.error) {
      throw new Error(`REMIND_MEMBERS_FAILED:${res.error.code ?? "unknown"}`);
    }
    const batch = (res.data ?? []) as Array<{ user_id: string }>;
    for (const row of batch) {
      memberSet.add(row.user_id);
    }
    if (batch.length < PAGE_SIZE) break;
  }
  return memberSet;
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: true });
    enforceRateLimit(`rules-remind:${session.userId}`, 5, 60_000, "Please wait before sending more reminders.");

    const input = await parseJsonBody(request, rulesRemindSchema, 16_384);
    const settings = await getPortalSettings();
    const rulesVersion = settings.rules_version;
    const supabase = getSupabaseAdmin();

    const [memberSet, acksRes, remindersRes, activeJobsRes] = await Promise.all([
      fetchActiveMemberIdsPaged(supabase),
      supabase
        .from("rules_acknowledgments")
        .select("user_id")
        .eq("rules_version", rulesVersion),
      supabase
        .from("rules_reminders")
        .select("user_id,last_reminded_at")
        .eq("rules_version", rulesVersion),
      supabase
        .from("bot_jobs")
        .select("payload")
        .eq("job_type", "RULES_REMINDER_DM")
        .in("status", ["PENDING", "PROCESSING"])
        .limit(500),
    ]);

    if (remindersRes.error && isMissingTableError(remindersRes.error)) {
      throw new HttpError(503, "MIGRATION_REQUIRED", "Migration 007 has not been applied yet.");
    }

    const ackedSet = new Set<string>(
      ((acksRes.data ?? []) as Array<{ user_id: string }>).map((r) => r.user_id),
    );

    const requestedIds = input.all
      ? [...memberSet].filter((id) => !ackedSet.has(id))
      : Array.from(new Set(input.userIds ?? [])).filter((id) => memberSet.has(id) && !ackedSet.has(id));

    const cutoffMs = Date.now() - REMIND_COOLDOWN_MS;
    const recentSet = new Set<string>();
    for (const row of (remindersRes.data ?? []) as Array<{ user_id: string; last_reminded_at: string }>) {
      const ms = Date.parse(row.last_reminded_at);
      if (Number.isFinite(ms) && ms > cutoffMs) {
        recentSet.add(row.user_id);
      }
    }
    for (const row of (activeJobsRes.data ?? []) as Array<{ payload: Record<string, unknown> | null }>) {
      const uid = typeof row.payload?.user_id === "string" ? row.payload.user_id : null;
      const ver = typeof row.payload?.rules_version === "string" ? row.payload.rules_version : null;
      if (uid && ver === rulesVersion) {
        recentSet.add(uid);
      }
    }

    let skippedRecent = 0;
    const toQueue: string[] = [];
    for (const userId of requestedIds) {
      if (recentSet.has(userId)) {
        skippedRecent += 1;
        continue;
      }
      if (toQueue.length >= MAX_BATCH) break;
      toQueue.push(userId);
    }

    if (toQueue.length > 0) {
      const nowIso = new Date().toISOString();
      const { error: jobErr } = await supabase.from("bot_jobs").insert(
        toQueue.map((userId) => ({
          application_id: null,
          role_request_id: null,
          job_type: "RULES_REMINDER_DM",
          status: "PENDING",
          requested_by: session.userId,
          payload: {
            user_id: userId,
            rules_version: rulesVersion,
            staff_id: session.userId,
          },
        })),
      );
      if (jobErr) {
        throw new Error(`REMIND_JOBS_INSERT_FAILED:${jobErr.code ?? "unknown"}`);
      }

      // Stamp last_reminded_at up front to guard against rapid duplicate blasts before the bot polls.
      const { error: upsertErr } = await supabase
        .from("rules_reminders")
        .upsert(
          toQueue.map((userId) => ({
            user_id: userId,
            rules_version: rulesVersion,
            last_reminded_at: nowIso,
          })),
          { onConflict: "user_id,rules_version" },
        );
      if (upsertErr) {
        // eslint-disable-next-line no-console
        console.error(`[rules-remind] reminder upsert failed (${upsertErr.code ?? "unknown"})`);
      }

      await recordAudit({
        actorId: session.userId,
        actorUsername: session.username,
        action: "RULES_REMINDER",
        targetUserId: toQueue.length === 1 ? toQueue[0] : null,
        targetLabel: toQueue.length === 1 ? toQueue[0] : `${toQueue.length} members`,
        details: { rulesVersion, queued: toQueue.length, skippedRecent, all: Boolean(input.all) },
      });
    }

    const response = jsonOk<RulesRemindResponse>({
      ok: true,
      queued: toQueue.length,
      skippedRecent,
    });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to queue rules reminders.");
  }
}
