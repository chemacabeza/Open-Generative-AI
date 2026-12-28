import { handle } from "@/lib/server/http";
import { getRuntime } from "@/lib/server/runtime";

/** All pictures of one model, with what is known about them. */
export const GET = (request: Request) => 
  handle(() => {
    const { previews, prompts } = getRuntime();
    const gallery = previews.gallery(new URL(request.url).searchParams.get("model"));
    const words = prompts?.suggested();
    const favorites = prompts?.favorites();
    return Response.json({ ...gallery, pictures: gallery.pictures.map((picture) => ({ ...picture, ...(favorites && { favorite: favorites.has(`photo-${picture.id}`) }), suggested: words?.get(picture.id) ?? words?.get(picture.sameAs ?? 0) ?? null })) });
  });
