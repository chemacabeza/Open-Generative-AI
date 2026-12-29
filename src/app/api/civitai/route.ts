import { field, withHub } from "@/lib/server/local/routes";

export const dynamic = "force-dynamic";

export const GET = () => withHub(async (local) => local.catalogView());

/** Imports a catalog, from its text or from a path the user typed. */
export const POST = (request: Request) =>
  withHub(async (local) => {
    const { text, path, creator } = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    if (typeof text === "string") local.catalog.import(text);
    else if (typeof path === "string") local.catalog.importFile(local.expand(path));
    else local.catalog.creator = creator;
    local.sync();
    return local.catalogView();
  });

/** Pins one version of a model, or none. */
export const PATCH = (request: Request) =>
  withHub(async (local) => {
    const { modelId, versionId } = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    local.catalog.pin(modelId, versionId);
    return local.catalogView();
  });

/** Adds one model from its address. */
export const PUT = (request: Request) =>
  withHub(async (local) => {
    const added = await local.catalog.addUrl(await field(request, "url"));
    return { ...local.catalogView(), added };
  });
