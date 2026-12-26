import { readFile } from "node:fs/promises";
import type { NextRequest } from "next/server";
import { handle, jsonError } from "@/lib/server/http";
import { getRuntime } from "@/lib/server/runtime";

export function GET(request: NextRequest, { params }: RouteContext<"/api/jobs/[id]/image">) {
  return handle(async () => {
    const image = getRuntime().jobs.image((await params).id);
    if (!image) return jsonError(404, "There is no saved image for this request.");
    let bytes: Buffer<ArrayBuffer>;
    try {
      bytes = await readFile(image.path);
    } catch {
      return jsonError(404, "The image file is missing from the data folder.");
    }
    const download = request.nextUrl.searchParams.has("download");
    return new Response(bytes, {
      headers: {
        "Content-Type": image.mime,
        "Cache-Control": "private, no-cache",
        "Content-Disposition": `${download ? "attachment" : "inline"}; filename="azulejo-${image.name}"`,
      },
    });
  });
}
