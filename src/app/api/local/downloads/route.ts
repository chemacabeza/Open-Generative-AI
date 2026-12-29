import { ModelError } from "@/lib/server/local/checkpoint";
import { field, withLocal } from "@/lib/server/local/routes";

/** Starts a download that the user confirmed. Everything is checked again here. */
export const POST = (request: Request) =>
  withLocal(async (local) => {
    const { repo, file, revision, folder } = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    await local.download(String(repo), String(file), String(revision), String(folder));
  });

/** Pauses, resumes or cancels everything that isn't finished. */
export const PATCH = (request: Request) =>
  withLocal(async ({ downloads }) => {
    const action = await field(request, "action");
    if (action !== "pause" && action !== "resume" && action !== "cancel") throw new ModelError("Choose pause, resume or cancel.");
    await downloads.all(action);
  });

/** How many downloads run together. */
export const PUT = (request: Request) => withLocal(async (local) => local.chooseAtOnce(await field(request, "atOnce")));
