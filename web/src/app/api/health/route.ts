import { jsonOk } from "@/lib/security";

export const dynamic = "force-dynamic";

export async function GET() {
  return jsonOk({ ok: true });
}
