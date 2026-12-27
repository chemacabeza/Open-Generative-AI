import { handle, jsonError } from "@/lib/server/http";
import { getRuntime } from "@/lib/server/runtime";

/** The picture next to an adapter. The page names the adapter by content, never a file. */
export const GET = (_request: Request, { params }: RouteContext<"/api/local/loras/[sha256]/preview">) =>
  handle(async () => {
    const image = getRuntime().local?.loras.preview((await params).sha256);
    if (!image) return jsonError(404, "There is no picture for this LoRA.");
    return new Response(image.bytes, { headers: { "Content-Type": image.mime, "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-cache" } });
  });
