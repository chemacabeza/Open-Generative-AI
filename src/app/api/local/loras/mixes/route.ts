import { field, withLocal } from "@/lib/server/local/routes";
import { parseLoras } from "@/lib/server/validation";

/** Saves a mix under a name, in place of one that has it. */
export const POST = (request: Request) =>
  withLocal(async ({ loraPrefs }) => {
    const { name, loras } = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    loraPrefs.save(name, parseLoras(loras));
  });

/** Gives a mix another name. */
export const PUT = (request: Request) =>
  withLocal(async ({ loraPrefs }) => {
    const { id, name } = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    loraPrefs.rename(id, name);
  });

/** Forgets a mix. The LoRA files stay. */
export const DELETE = (request: Request) => withLocal(async ({ loraPrefs }) => loraPrefs.remove(await field(request, "id")));
