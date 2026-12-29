import type { Area } from "./cloudProxy";
import { handle } from "./http";
import { getRuntime } from "./runtime";

/** The methods of one part of MuAPI, for a route that takes the rest of the address. */
export function passOn(area: Area) {
  const answer = (request: Request, { params }: { params: Promise<{ path?: string[] }> }) => handle(async () => getRuntime().cloud.forward(area, (await params).path ?? [], request));
  return { GET: answer, POST: answer, PUT: answer, PATCH: answer, DELETE: answer };
}
