import { handle, jsonError } from "@/lib/server/http";
import { getRuntime } from "@/lib/server/runtime";

export function GET(_request: Request, { params }: RouteContext<"/api/jobs/[id]">) {
  return handle(async () => {
    const job = getRuntime().jobs.get((await params).id);
    return job ? Response.json(job) : jsonError(404, "The studio has no record of this request.");
  });
}

export function DELETE(_request: Request, { params }: RouteContext<"/api/jobs/[id]">) {
  return handle(async () => {
    getRuntime().jobs.delete((await params).id);
    return new Response(null, { status: 204 });
  });
}
