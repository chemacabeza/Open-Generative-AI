import { handle, jsonError } from "@/lib/server/http";
import { getRuntime } from "@/lib/server/runtime";

export function POST(_request: Request, { params }: RouteContext<"/api/jobs/[id]/cancel">) {
  return handle(async () => {
    const job = getRuntime().jobs.cancel((await params).id);
    return job ? Response.json(job) : jsonError(404, "The studio has no record of this request.");
  });
}
