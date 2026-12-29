import { handle, jsonError } from "@/lib/server/http";
import type { Offers } from "@/lib/server/mixer/offers";
import { getRuntime } from "@/lib/server/runtime";

export const dynamic = "force-dynamic";

const withOffers = (work: (offers: Offers) => unknown) =>
  handle(async () => {
    const { offers } = getRuntime();
    if (!offers) return jsonError(404, "Local AI isn’t part of this studio.");
    await work(offers);
    return Response.json(offers.view());
  });
const body = async (request: Request) => ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;

/** The proposed LoRAs. Starts nothing. */
export const GET = () => withOffers(() => undefined);
/** The one approval for the list. */
export const POST = (request: Request) => withOffers(async (offers) => { const { ids, total } = await body(request); offers.approve(ids, total); });
/** Pauses or resumes the downloads of this list. */
export const PATCH = (request: Request) => withOffers(async (offers) => offers.control((await body(request)).action));
