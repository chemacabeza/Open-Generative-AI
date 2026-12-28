import { handle, jsonError } from "@/lib/server/http";
import { getRuntime } from "@/lib/server/runtime";

/** Takes a LoRA file in parts. The type is one that other sites can't send without asking. */
export const POST = (request: Request) =>
  handle(async () => {
    const { women } = getRuntime();
    if (!women) return jsonError(404, "Women Studio needs Local AI.");
    if (request.headers.get("content-type") !== "application/octet-stream") return jsonError(415, "Send the file itself.");
    const query = new URL(request.url).searchParams;
    const at = Number(query.get("at") ?? 0);
    if (!Number.isSafeInteger(at) || at < 0) return jsonError(400, "That part can’t be used.");
    return Response.json({ sha256: await women.receive(request.body, { name: query.get("name") ?? "", upload: query.get("upload"), at, last: query.get("last") === "1" }) });
  });
