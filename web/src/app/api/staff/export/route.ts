import { NextResponse } from "next/server";
import { applyRefreshedSessionCookie, requireStaff } from "@/lib/auth";
import { jsonError } from "@/lib/security";
import { csvEscapeCell } from "@/lib/settings";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { ApplicationRow } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const { session, refreshed } = await requireStaff(request, { forceRefreshRoles: false });
    const supabase = getSupabaseAdmin();

    const { data, error } = await supabase
      .from("applications")
      .select(
        "id,user_id,username,character_name,character_age,ooc_age,status,assigned_role_id,agreement_accepted,agreement_version,submitted_at,reviewed_by,reviewed_at,rejection_reason,ck_by,ck_at,ck_reason,created_at",
      )
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(2000);

    if (error) {
      throw new Error(`CSV_EXPORT_FAILED:${error.code ?? "unknown"}`);
    }

    const rows = (data ?? []) as Array<Partial<ApplicationRow>>;
    const headers = [
      "id",
      "user_id",
      "username",
      "character_name",
      "character_age",
      "ooc_age",
      "status",
      "assigned_role_id",
      "agreement_accepted",
      "agreement_version",
      "submitted_at",
      "reviewed_by",
      "reviewed_at",
      "rejection_reason",
      "ck_by",
      "ck_at",
      "ck_reason",
      "created_at",
    ];

    const lines = [headers.join(",")];
    for (const row of rows) {
      lines.push(
        headers
          .map((key) => csvEscapeCell((row as Record<string, unknown>)[key]))
          .join(","),
      );
    }

    const dateStamp = new Date().toISOString().slice(0, 10);
    const response = new NextResponse(lines.join("\r\n"), {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="faction-applications-${dateStamp}.csv"`,
        "Cache-Control": "no-store",
        ...(rows.length >= 2000 ? { "X-Truncated": "true" } : {}),
      },
    });
    return applyRefreshedSessionCookie(response, session, refreshed);
  } catch (err) {
    return jsonError(err, "Failed to export CSV.");
  }
}
