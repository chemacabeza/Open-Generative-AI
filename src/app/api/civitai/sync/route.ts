import { field, withHub } from "@/lib/server/local/routes";

/** Imports, matches and refreshes in the background. Never downloads a model. */
export const POST = (request: Request) =>
  withHub(async (local) => {
    local.sync((await field(request, "again")) === true);
    return local.catalogView();
  });
