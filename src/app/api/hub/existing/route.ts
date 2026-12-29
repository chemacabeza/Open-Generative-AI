import { withLocal } from "@/lib/server/local/routes";

/** Uses the copy of a Hub file that is already on this computer. */
export const POST = (request: Request) =>
  withLocal(async (local) => {
    const { repo, file } = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    await local.useExisting(String(repo), String(file));
  });
