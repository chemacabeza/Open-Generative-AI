import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import type { NextRequest } from "next/server";
import { handle, jsonError } from "@/lib/server/http";
import { getRuntime } from "@/lib/server/runtime";

/** A result's file. Videos and sounds are asked for in pieces, so that the player can skip ahead. */
export function GET(request: NextRequest, { params }: RouteContext<"/api/jobs/[id]/image">) {
  return handle(async () => {
    const part = Number(request.nextUrl.searchParams.get("file") ?? 0);
    const image = getRuntime().jobs.image((await params).id, Number.isInteger(part) && part >= 0 ? part : -1);
    if (!image) return jsonError(404, "There is no saved image for this request.");
    const size = await stat(image.path).then((found) => found.size, () => null);
    if (size === null) return jsonError(404, "The image file is missing from the data folder.");
    const download = request.nextUrl.searchParams.has("download");
    const headers = {
      "Content-Type": image.mime,
      "Cache-Control": "private, no-cache",
      "Accept-Ranges": "bytes",
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="azulejo-${image.name}"`,
    };
    const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") ?? "");
    let [start, end] = [0, size - 1];
    if (range && (range[1] || range[2])) {
      if (range[1]) [start, end] = [Number(range[1]), range[2] ? Math.min(Number(range[2]), size - 1) : size - 1];
      else start = Math.max(0, size - Number(range[2]));
      if (start > end) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    } else if (range) return new Response(null, { status: 416 });
    const body = size === 0 ? null : (Readable.toWeb(createReadStream(image.path, { start, end })) as ReadableStream);
    return new Response(body, {
      status: range ? 206 : 200,
      headers: { ...headers, "Content-Length": String(end - start + 1), ...(range && { "Content-Range": `bytes ${start}-${end}/${size}` }) },
    });
  });
}
