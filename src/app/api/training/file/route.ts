import { createReadStream, statSync } from "node:fs";
import { Readable } from "node:stream";
import { handle, jsonError } from "@/lib/server/http";
import { getRuntime } from "@/lib/server/runtime";

const TYPE: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" };

/** One picture of a dataset. The store decides which names are allowed. */
export const GET = (request: Request) =>
  handle(() => {
    const { searchParams } = new URL(request.url);
    const file = getRuntime().training.store.picture(searchParams.get("dataset"), searchParams.get("name"));
    if (!file) return jsonError(404, "That picture isn't there.");
    return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream, {
      headers: { "Content-Type": TYPE[file.split(".").at(-1)!], "Content-Length": String(statSync(file).size), "Cache-Control": "private, no-cache", "X-Content-Type-Options": "nosniff" },
    });
  });
