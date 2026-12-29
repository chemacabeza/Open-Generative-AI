import type { NextRequest } from "next/server";
import { handle, jsonError } from "@/lib/server/http";
import type { Prompts } from "@/lib/server/prompts/prompts";
import { getRuntime } from "@/lib/server/runtime";

export const dynamic = "force-dynamic";

type Body = Record<string, unknown>;

const ACTIONS: Record<string, (prompts: Prompts, body: Body) => unknown> = {
  start: (prompts) => prompts.start(),
  pause: (prompts) => prompts.pause(),
  retry: (prompts) => prompts.retry(),
  again: (prompts, { keys }) => prompts.again(keys),
  favorite: (prompts, { key, on }) => prompts.favorite(key, on),
  edit: (prompts, { key, prompt, negative }) => prompts.edit(key, prompt, negative),
  restore: (prompts, { key }) => prompts.restore(key),
  save: (prompts, { name, value }) => ({ saved: prompts.save(name, value) }),
  duplicate: (prompts, { key }) => ({ saved: prompts.duplicate(key) }),
  rename: (prompts, { key, name }) => prompts.rename(key, name),
  import: (prompts, { text }) => ({ imported: prompts.import(text) }),
  remove: (prompts, { key }) => prompts.remove(key),
};
const MISSING = "The Prompt Gallery needs Local AI, which is part of the desktop app and of the Docker version.";

/** The progress, and with ?cards also everything in the gallery. */
export const GET = ({ nextUrl }: NextRequest) =>
  handle(async () => {
    const { prompts } = getRuntime();
    return prompts ? Response.json(await prompts.view(nextUrl.searchParams.has("cards"))) : jsonError(404, MISSING);
  });

export const POST = (request: Request) =>
  handle(async () => {
    const { prompts } = getRuntime();
    if (!prompts) return jsonError(404, MISSING);
    if (!request.headers.get("content-type")?.startsWith("application/json")) return jsonError(415, "Send the request as JSON.");
    const body = (await request.json().catch(() => null)) as Body | null;
    const act = typeof body?.action === "string" && Object.hasOwn(ACTIONS, body.action) ? ACTIONS[body.action] : null;
    if (!body || !act) return jsonError(400, "That isn’t something the gallery can do.");
    const said = await act(prompts, body);
    return Response.json({ ...(await prompts.view(true)), ...(said as object | undefined) });
  });
