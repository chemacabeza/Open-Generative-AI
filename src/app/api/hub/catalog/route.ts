import type { CatalogRequest } from "@/lib/models";
import { withHub, withLocal } from "@/lib/server/local/routes";

export const dynamic = "force-dynamic";

const bodyOf = async (request: Request) => ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;

/** What was found on Hugging Face so far. */
export const GET = () => withHub(async (local) => local.modelCatalog());

/** Looks for models in the background, again or further. Downloads none. */
export const POST = (request: Request) =>
  withHub(async (local) => {
    local.lookForModels((await bodyOf(request)) as CatalogRequest);
    return local.modelCatalog();
  });

/** Starts the models that the user approved together. */
export const PUT = (request: Request) =>
  withLocal(async (local) => {
    const { items, folder } = await bodyOf(request);
    await local.downloadModels(items, folder);
  });
