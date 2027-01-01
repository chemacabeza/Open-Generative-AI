import { handle, jsonError } from "@/lib/server/http";
import { getRuntime } from "@/lib/server/runtime";

export const dynamic = "force-dynamic";

/** The photograph kept for a created character, or an earlier profile picture of anybody. Its address changes with it. */
export const GET = (request: Request) =>
  handle(() => {
    const query = new URL(request.url).searchParams;
    const { women } = getRuntime();
    const [id, version] = [query.get("id") ?? "", query.get("version")];
    const kept = version === null ? women?.photo(id) : null;
    const found = kept ? { bytes: kept, mime: "image/webp" } : version === null ? null : women?.earlier(id, Number(version));
    return found ? new Response(new Uint8Array(found.bytes), { headers: { "Content-Type": found.mime, "Cache-Control": "private, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" } }) : jsonError(404, "She has no photograph yet.");
  });
