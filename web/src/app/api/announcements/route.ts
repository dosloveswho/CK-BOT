import { isMissingTableError } from "@/lib/audit";
import { jsonError, jsonOk } from "@/lib/security";
import { getSupabaseAdmin } from "@/lib/supabase";
import type { AnnouncementPublicRow, PublicAnnouncementsListResponse } from "@/lib/types";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from("announcements")
      .select("id,title,body,kind,pinned,discord_posted,created_at")
      .order("pinned", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(5);

    if (error) {
      if (isMissingTableError(error)) {
        return jsonOk<PublicAnnouncementsListResponse>({ items: [] });
      }
      throw new Error(`ANNOUNCEMENTS_PUBLIC_FAILED:${error.code ?? "unknown"}`);
    }

    const response = jsonOk<PublicAnnouncementsListResponse>({
      items: (data ?? []) as AnnouncementPublicRow[],
    });
    response.headers.set("Cache-Control", "public, s-maxage=30, stale-while-revalidate=60");
    return response;
  } catch (err) {
    return jsonError(err, "Failed to load announcements.");
  }
}
