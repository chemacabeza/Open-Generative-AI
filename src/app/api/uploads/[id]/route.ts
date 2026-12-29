import { readFile } from "node:fs/promises";
import { handle, jsonError } from "@/lib/server/http";
import { getRuntime } from "@/lib/server/runtime";

export const dynamic = "force-dynamic";

export const GET = (_request: Request, { params }: RouteContext<"/api/uploads/[id]">) =>
  handle(async () => {
    const file = getRuntime().uploads.find((await params).id);
    if (!file) return jsonError(404, "That file isn't here anymore.");
    return new Response(new Uint8Array(await readFile(file.path)), { headers: { "Content-Type": file.mime, "Cache-Control": "private, max-age=3600", "Content-Disposition": "inline" } });
  });
