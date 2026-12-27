import { jsonError } from "@/lib/server/http";
import { PICKED_HEADER } from "@/lib/server/localOnly";
import { withHub, withLocal } from "@/lib/server/local/routes";

const bodyOf = async (request: Request) => ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;

/** Compares a file from the native file picker with the published one. Only the desktop shell can send this, never the page. */
export async function POST(request: Request) {
  if (request.headers.get(PICKED_HEADER) !== "1") return jsonError(403, "Choose the downloaded file with the file picker.");
  return withHub(async (local) => {
    const { repo, file, revision, path } = await bodyOf(request);
    return local.checkImport(String(repo), String(file), String(revision), String(path));
  });
}

/** Uses the file that was just checked, where it is or as a copy. */
export const PUT = (request: Request) =>
  withLocal(async (local) => {
    const { id, how, folder } = await bodyOf(request);
    await local.finishImport(id, how, String(folder));
  });
