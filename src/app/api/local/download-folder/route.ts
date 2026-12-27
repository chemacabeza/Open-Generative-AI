import { field, withLocal } from "@/lib/server/local/routes";

export const PUT = (request: Request) => withLocal(async (local) => local.chooseDownloadFolder(await field(request, "path")));
