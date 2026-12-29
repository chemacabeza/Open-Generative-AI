import { handle, jsonError } from "@/lib/server/http";
import { getRuntime } from "@/lib/server/runtime";

const MAX = 60e6;

/** The pictures of one dataset, or the log of one job. */
export const GET = (request: Request) =>
  handle(() => {
    const { searchParams } = new URL(request.url);
    const { training } = getRuntime();
    return searchParams.has("log") ? Response.json({ log: training.log(searchParams.get("log")) }) : Response.json(training.images(searchParams.get("dataset")));
  });

/** Adds one picture from this computer. The body is the file itself. */
export const POST = (request: Request) =>
  handle(async () => {
    if (Number(request.headers.get("content-length")) > MAX) return jsonError(413, "Choose pictures smaller than 60 MB.");
    const bytes = Buffer.from(await request.arrayBuffer());
    if (bytes.length > MAX) return jsonError(413, "Choose pictures smaller than 60 MB.");
    const { training } = getRuntime();
    training.addLocalImage(new URL(request.url).searchParams.get("dataset"), bytes);
    return Response.json({ added: true });
  });
