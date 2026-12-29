import { readFile } from "node:fs/promises";
import { handle, jsonError } from "@/lib/server/http";
import { getRuntime } from "@/lib/server/runtime";

/** An example picture of a proposed LoRA. The page names it by the list, never by an address. */
export const GET = (_request: Request, { params }: RouteContext<"/api/mixer/offers/[id]/[at]">) =>
  handle(async () => {
    const { id, at } = await params;
    const file = /^\d$/.test(at) ? await getRuntime().offers?.picture(id, Number(at)) : null;
    if (!file) return jsonError(404, "There is no picture.");
    return new Response(new Uint8Array(await readFile(file)), { headers: { "Content-Type": "image/webp", "X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=86400" } });
  });
