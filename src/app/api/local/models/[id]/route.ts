import { withLocal } from "@/lib/server/local/routes";

/** Forgets a model. Its file stays where it is. */
export const DELETE = (_request: Request, { params }: RouteContext<"/api/local/models/[id]">) =>
  withLocal(async ({ registry }) => registry.remove((await params).id));
