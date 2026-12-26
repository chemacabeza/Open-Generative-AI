import type { NextRequest } from "next/server";
import { handle, jsonError } from "@/lib/server/http";
import { getRuntime } from "@/lib/server/runtime";
import { parseCreateRequest } from "@/lib/server/validation";

export function GET(request: NextRequest) {
  return handle(() => {
    const limit = Math.trunc(Number(request.nextUrl.searchParams.get("limit"))) || 24;
    return Response.json(getRuntime().jobs.list(Math.min(Math.max(limit, 1), 500)));
  });
}

export function POST(request: NextRequest) {
  return handle(async () => {
    // Browsers can't send this type to another site without asking first.
    if (!request.headers.get("content-type")?.startsWith("application/json")) {
      return jsonError(415, "Send the request as JSON.");
    }
    const { id, input } = parseCreateRequest(await request.json().catch(() => null));
    // Answer once the request is recorded; the submission continues on the server.
    const { job, created } = getRuntime().jobs.create(id, input);
    return Response.json(job, { status: created ? 201 : 200 });
  });
}
