import { handle, jsonError } from "@/lib/server/http";
import { getRuntime } from "@/lib/server/runtime";

/** Keeps a file the user chose as input. The type is one that other sites can't send without asking. */
export const POST = (request: Request) =>
  handle(async () => {
    if (request.headers.get("content-type") !== "application/octet-stream") return jsonError(415, "Send the file itself.");
    const { id, type, width, height, size } = await getRuntime().uploads.save(request.body);
    return Response.json({ id, type, width, height, size }, { status: 201 });
  });
