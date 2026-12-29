import { createReadStream, statSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { handle, jsonError } from "@/lib/server/http";
import { getRuntime } from "@/lib/server/runtime";

const TYPE: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp" };

/** One picture. Its address names the content, so a browser may keep it. */
export const GET = (request: Request) =>
  handle(() => {
    const query = new URL(request.url).searchParams;
    const { photos } = getRuntime();
    const image = query.get("image");
    const file = photos.file(image, query.get("small") === "1", query.get("cover"));
    return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream, {
      headers: {
        "Content-Type": TYPE[path.extname(file)],
        "Content-Length": String(statSync(file).size),
        "Cache-Control": "private, max-age=31536000, immutable",
        ...(query.get("save") === "1" && { "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(photos.nameOf(image))}` }),
      },
    });
  });

/** The small version of a picture, made by the page. */
export const PUT = (request: Request) =>
  handle(async () => {
    if (request.headers.get("content-type") !== "application/octet-stream") return jsonError(415, "Send the file itself.");
    if (Number(request.headers.get("content-length")) > 500_000) return jsonError(413, "That isn't a small picture.");
    getRuntime().photos.thumbnail(new URL(request.url).searchParams.get("image"), Buffer.from(await request.arrayBuffer()));
    return Response.json({ saved: true });
  });
