import { createReadStream, statSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { handle } from "@/lib/server/http";
import { getRuntime } from "@/lib/server/runtime";

const TYPE: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp" };

/** Large enough for the largest card on a sharp screen. */
const SMALL = { width: 600, height: 800 };
/** Making one takes longer than sending it, and a library shows the same ones again and again. About 15 MB at most. */
const KEPT = 400;
const kept = new Map<string, Buffer | null>();
async function smallOf(file: string): Promise<Buffer | null> {
  const { mtimeMs, size } = statSync(file);
  const key = `${file} ${mtimeMs} ${size}`;
  const known = kept.get(key);
  if (known !== undefined) return known;
  const made = await small(file);
  if (kept.size >= KEPT) kept.delete(kept.keys().next().value!);
  kept.set(key, made);
  return made;
}

/** The part of a picture that a card shows. A person's head is at the top of a tall picture, and anywhere in a wide one. */
async function small(file: string): Promise<Buffer | null> {
  try {
    const { default: sharp } = await import("sharp");
    const { width, height, autoOrient } = await sharp(file).metadata();
    const [across, down] = [autoOrient?.width ?? width, autoOrient?.height ?? height];
    if (across < SMALL.width || down < SMALL.height) return null;
    return await sharp(file).rotate().resize({ ...SMALL, fit: "cover", position: across / down > 0.76 ? sharp.strategy.attention : "top" }).webp({ quality: 86 }).toBuffer();
  } catch {
    return null; // the picture itself still works
  }
}

/** One picture. The address changes with the content, so a browser may keep it. */
export const GET = (request: Request) =>
  handle(async () => {
    const { searchParams } = new URL(request.url);
    const { previews } = getRuntime();
    const lora = searchParams.get("lora");
    const file = lora ? previews.coverFile(lora) : previews.file(searchParams.get("model"), searchParams.get("image"));
    const cache = searchParams.get("v") ? "private, max-age=31536000, immutable" : "private, no-cache";
    const cut = searchParams.has("small") ? await smallOf(file) : null;
    if (cut) return new Response(new Uint8Array(cut), { headers: { "Content-Type": "image/webp", "Cache-Control": cache, "X-Content-Type-Options": "nosniff" } });
    return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream, {
      headers: { "Content-Type": TYPE[path.extname(file)], "Content-Length": String(statSync(file).size), "Cache-Control": cache, "X-Content-Type-Options": "nosniff" },
    });
  });
