import type { NextRequest } from "next/server";
import { handle, jsonError } from "@/lib/server/http";
import { findModel, localModelInfo } from "@/lib/models";
import { parseCloud, toolName, toolOutput } from "@/lib/server/cloud";
import { getRuntime } from "@/lib/server/runtime";
import { parseCreateRequest } from "@/lib/server/validation";

export function GET(request: NextRequest) {
  return handle(() => {
    const limit = Math.trunc(Number(request.nextUrl.searchParams.get("limit"))) || 24;
    const within = Math.min(Math.max(limit, 1), 500);
    const woman = request.nextUrl.searchParams.get("woman");
    return Response.json(woman ? getRuntime().jobs.ofWoman(woman, within) : getRuntime().jobs.list(within));
  });
}

export function POST(request: NextRequest) {
  return handle(async () => {
    // Browsers can't send this type to another site without asking first.
    if (!request.headers.get("content-type")?.startsWith("application/json")) {
      return jsonError(415, "Send the request as JSON.");
    }
    const { jobs, local, uploads } = getRuntime();
    const find = (model: string) => findModel(model) ?? local?.registry.list().filter((each) => each.id === model).map(localModelInfo)[0];
    const { id, input, modelName } = parseCreateRequest(await request.json().catch(() => null), find, (value, prompt) => parseCloud(value, prompt, uploads));
    // Answer once the request is recorded; the submission continues on the server.
    const { job, created } = jobs.create(id, input.mode === "local" && !input.cloud && local ? local.prepare(input) : input, input.cloud ? toolName(input.cloud.tool) : modelName, input.cloud ? toolOutput(input.cloud.tool) : "image");
    return Response.json(job, { status: created ? 201 : 200 });
  });
}
