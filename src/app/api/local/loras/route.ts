import { withHub, withLocal } from "@/lib/server/local/routes";
import { parseLoras } from "@/lib/server/validation";

const bodyOf = async (request: Request) => ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;

/** Checks a mix against the files that are really here, right before the page uses it. Changes nothing. */
export const POST = (request: Request) =>
  withHub(async (local) => {
    const { model, loras } = await bodyOf(request);
    return { loras: local.checkLoras(model, parseLoras(loras)) };
  });

/** Changes a favorite, or how the list looks and is ordered. */
export const PUT = (request: Request) =>
  withLocal(async ({ loraPrefs }) => {
    const { favorite, on, view, tiles, sort, order, individual, character, version, lora, strength } = await bodyOf(request);
    if (view !== undefined) loraPrefs.show(view);
    else if (tiles !== undefined) loraPrefs.resize(tiles);
    else if (sort !== undefined) loraPrefs.order(sort);
    else if (order !== undefined) loraPrefs.arrange(order);
    else if (individual !== undefined) loraPrefs.separate(individual);
    else if (character !== undefined) loraPrefs.choose(character, version ?? null);
    else if (lora !== undefined) loraPrefs.strengthen(lora, strength ?? null);
    else loraPrefs.favorite(favorite, on);
  });
