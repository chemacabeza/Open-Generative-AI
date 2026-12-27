import { handle, jsonError } from "../http";
import { getRuntime } from "../runtime";
import type { LocalAi } from "./localAi";

/** One field of a JSON request, whatever it is. */
export const field = async (request: Request, name: string): Promise<unknown> => ((await request.json().catch(() => null)) as Record<string, unknown> | null)?.[name];

/** Runs a change to the local models, then answers with the whole state. */
export const withLocal = (work: (local: LocalAi) => unknown) =>
  handle(async () => {
    const { local } = getRuntime();
    if (!local) return jsonError(404, "Local AI is part of the desktop app.");
    await work(local);
    return Response.json(await local.view());
  });

/** Answers a question about the Hub. */
export const withHub = (work: (local: LocalAi) => Promise<unknown>) =>
  handle(async () => {
    const { local } = getRuntime();
    return local ? Response.json(await work(local)) : jsonError(404, "Local AI is part of the desktop app.");
  });
