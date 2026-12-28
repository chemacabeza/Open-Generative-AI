import { handle, jsonError } from "@/lib/server/http";
import { getRuntime } from "@/lib/server/runtime";

/** Takes a picture or a ZIP file, in parts when it is large. The type is one that other sites can't send without asking. */
export const POST = (request: Request) =>
  handle(async () => {
    if (request.headers.get("content-type") !== "application/octet-stream") return jsonError(415, "Send the file itself.");
    const query = new URL(request.url).searchParams;
    const at = Number(query.get("at") ?? 0);
    if (!Number.isSafeInteger(at) || at < 0) return jsonError(400, "That part can't be used.");
    return Response.json({ result: await getRuntime().photos.receive(request.body, { name: query.get("name") ?? "picture", album: query.get("album") || null, upload: query.get("upload"), at, last: query.get("last") === "1" }) });
  });
