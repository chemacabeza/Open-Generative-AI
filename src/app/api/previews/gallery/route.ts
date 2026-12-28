import { handle } from "@/lib/server/http";
import { getRuntime } from "@/lib/server/runtime";

/** All pictures of one model, with what is known about them. */
export const GET = (request: Request) => handle(() => Response.json(getRuntime().previews.gallery(new URL(request.url).searchParams.get("model"))));
