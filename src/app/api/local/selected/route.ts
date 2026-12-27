import { field, withLocal } from "@/lib/server/local/routes";

/** Remembers which model to start with next time. */
export const PUT = (request: Request) => withLocal(async ({ registry }) => registry.select(await field(request, "model")));
