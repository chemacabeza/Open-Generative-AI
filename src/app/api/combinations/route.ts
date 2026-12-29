import type { Combinations } from "@/lib/server/combinations";
import { handle, jsonError } from "@/lib/server/http";
import { getRuntime } from "@/lib/server/runtime";

export const dynamic = "force-dynamic";

type Body = Record<string, unknown>;

/** Some answer which combination there is now. */
const ACTIONS: Record<string, (all: Combinations, body: Body) => string | void> = {
  save: (all, body) => all.save(body),
  rename: (all, { id, name }) => all.rename(id, name),
  duplicate: (all, { id }) => all.duplicate(id),
  favorite: (all, { id, on }) => all.favorite(id, on),
  remove: (all, { id }) => all.remove(id),
};

export const GET = () => handle(() => Response.json({ combinations: getRuntime().combinations.view() }));

/** Every change names one action, and answers with the whole list. */
export const POST = (request: Request) =>
  handle(async () => {
    if (!request.headers.get("content-type")?.startsWith("application/json")) return jsonError(415, "Send the request as JSON.");
    const body = (await request.json().catch(() => null)) as Body | null;
    const act = typeof body?.action === "string" && Object.hasOwn(ACTIONS, body.action) ? ACTIONS[body.action] : null;
    if (!body || !act) return jsonError(400, "That isn’t something that can be done with a combination.");
    const { combinations } = getRuntime();
    const id = act(combinations, body);
    return Response.json({ combinations: combinations.view(), ...(id && { id }) });
  });
