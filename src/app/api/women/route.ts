import { handle, jsonError } from "@/lib/server/http";
import { getRuntime } from "@/lib/server/runtime";
import type { Women } from "@/lib/server/women/women";

export const dynamic = "force-dynamic";

type Body = Record<string, unknown>;

/** What an action answers besides the new state: whom it added, or what Civitai says. */
const ACTIONS: Record<string, (women: Women, body: Body) => unknown> = {
  favorite: (women, { id, on }) => women.favorite(id, on),
  remember: (women, { id, prefs }) => women.remember(id, prefs),
  look: (women, { id, look, on }) => women.look(id, look, on),
  rename: (women, { id, name }) => women.rename(id, name),
  cover: (women, { id, job }) => women.cover(id, job),
  "restore-cover": (women, { id, version }) => women.restoreCover(id, version),
  gallery: (women, { id, job, on }) => women.gallery(id, job, on),
  original: async (women, body) => ({ original: await women.original(body) }),
  "save-profile": async (women, body) => ({ saved: await women.saveProfile(body) }),
  link: (women, body) => women.link(body),
  unlink: (women, { id }) => women.unlink(id),
  restore: (women, { id }) => women.restore(id),
  remove: (women, { id }) => women.remove(id),
  add: (women, body) => ({ added: women.add(body) }),
  "look-up": async (women, { url }) => ({ offer: await women.lookUp(url) }),
  "add-civitai": async (women, body) => ({ added: await women.addCivitai(body) }),
};
const MISSING = "Women Studio needs Local AI, which is part of the desktop app and of the Docker version.";

export const GET = () =>
  handle(() => {
    const { women } = getRuntime();
    return women ? Response.json(women.view()) : jsonError(404, MISSING);
  });

/** Every change names one action, and answers with the whole state. */
export const POST = (request: Request) =>
  handle(async () => {
    const { women } = getRuntime();
    if (!women) return jsonError(404, MISSING);
    if (!request.headers.get("content-type")?.startsWith("application/json")) return jsonError(415, "Send the request as JSON.");
    const body = (await request.json().catch(() => null)) as Body | null;
    const act = typeof body?.action === "string" && Object.hasOwn(ACTIONS, body.action) ? ACTIONS[body.action] : null;
    if (!body || !act) return jsonError(400, "That isn’t something Women Studio can do.");
    const said = await act(women, body);
    return Response.json({ ...women.view(), ...(said as object | undefined) });
  });
