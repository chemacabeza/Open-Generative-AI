import { createReadStream, statSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { handle } from "@/lib/server/http";
import { getRuntime } from "@/lib/server/runtime";

const TYPE: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp" };

/** One picture. The address changes with the content, so a browser may keep it. */
export const GET = (request: Request) =>
  handle(() => {
    const { searchParams } = new URL(request.url);
    const { previews } = getRuntime();
    const lora = searchParams.get("lora");
    const file = lora ? previews.coverFile(lora) : previews.file(searchParams.get("model"), searchParams.get("image"));
    return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream, {
      headers: { "Content-Type": TYPE[path.extname(file)], "Content-Length": String(statSync(file).size), "Cache-Control": searchParams.get("v") ? "private, max-age=31536000, immutable" : "private, no-cache", "X-Content-Type-Options": "nosniff" },
    });
  });
