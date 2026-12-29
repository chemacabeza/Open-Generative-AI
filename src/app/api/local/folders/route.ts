import { field, withLocal } from "@/lib/server/local/routes";

/** Adds a folder to look in, and scans. Only the names of model files in it are ever shown. */
export const POST = (request: Request) => withLocal(async (local) => local.addFolder(await field(request, "path")));

/** Stops looking there. The folder and its files stay. */
export const DELETE = (request: Request) => withLocal(async (local) => local.removeFolder(await field(request, "path")));
