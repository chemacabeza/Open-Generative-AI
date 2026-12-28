import { handle } from "@/lib/server/http";
import { getRuntime } from "@/lib/server/runtime";

export const dynamic = "force-dynamic";

/** Goes to Google's own sign-in page. The proxy has already checked that the host is this computer. */
export const GET = (request: Request) =>
  handle(() => new Response(null, { status: 302, headers: { "Cache-Control": "no-store", Location: getRuntime().photos.google.begin(`http://${request.headers.get("host")}/api/photos/google/callback`) } }));
