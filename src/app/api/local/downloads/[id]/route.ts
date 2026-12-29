import { field, withLocal } from "@/lib/server/local/routes";

type Context = RouteContext<"/api/local/downloads/[id]">;

export const PATCH = (request: Request, { params }: Context) =>
  withLocal(async ({ downloads }) => {
    const { id } = await params;
    return (await field(request, "action")) === "pause" ? downloads.pause(id) : downloads.resume(id);
  });

/** Cancels it and deletes the partial file. A finished model stays. */
export const DELETE = (_request: Request, { params }: Context) => withLocal(async ({ downloads }) => downloads.cancel((await params).id));
