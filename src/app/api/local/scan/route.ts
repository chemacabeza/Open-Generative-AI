import { field, withLocal } from "@/lib/server/local/routes";

/** Looks for model files in the known folders. */
export const POST = () => withLocal((local) => local.look());

/** Adds and selects one result of the last scan. */
export const PUT = (request: Request) => withLocal(async (local) => local.registry.select((await local.add(local.scan.file(await field(request, "id")))).id));
