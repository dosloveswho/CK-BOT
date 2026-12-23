import { clearSessionCookie } from "@/lib/auth";
import { assertSameOrigin, jsonError, jsonOk } from "@/lib/security";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const response = jsonOk({ ok: true });
    clearSessionCookie(response);
    return response;
  } catch (err) {
    return jsonError(err, "Unable to sign out.");
  }
}
