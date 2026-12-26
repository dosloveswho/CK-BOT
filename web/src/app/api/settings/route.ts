import { jsonOk } from "@/lib/security";
import { getPortalSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

export async function GET() {
  const s = await getPortalSettings();
  const response = jsonOk({
    recruitmentOpen: s.recruitment_open,
    recruitmentClosedMessage: s.recruitment_closed_message,
    publicRosterEnabled: s.public_roster_enabled,
    bannerUrl: s.banner_url,
    tagline: s.tagline,
    faqText: s.faq_text,
    rulesVersion: s.rules_version,
  });
  response.headers.set("Cache-Control", "public, s-maxage=30, stale-while-revalidate=60");
  return response;
}
