import { handle, jsonError } from "@/lib/server/http";
import { getRuntime } from "@/lib/server/runtime";

/** Looks for an existing result again. Never starts a new image. */
export function POST(_request: Request, { params }: RouteContext<"/api/jobs/[id]/recheck">) {
  return handle(async () => {
    const job = getRuntime().jobs.recheck((await params).id);
    return job ? Response.json(job) : jsonError(404, "The studio has no record of this request.");
  });
}
