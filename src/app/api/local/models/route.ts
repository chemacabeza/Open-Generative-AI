import { jsonError } from "@/lib/server/http";
import { PICKED_HEADER } from "@/lib/server/localOnly";
import { ModelError } from "@/lib/server/local/checkpoint";
import { withLocal } from "@/lib/server/local/routes";

/** Adds files the user chose in the native file picker. Only the desktop shell can send this, never the page. */
export async function POST(request: Request) {
  if (request.headers.get(PICKED_HEADER) !== "1") return jsonError(403, "Choose model files with the file picker.");
  return withLocal(async (local) => {
    const { paths } = (await request.json()) as { paths: string[] };
    for (const path of paths) {
      try {
        await local.pick(path);
      } catch (error) {
        if (error instanceof ModelError) throw new ModelError(`${path.split("/").at(-1)}: ${error.message}`);
        throw error;
      }
    }
  });
}
