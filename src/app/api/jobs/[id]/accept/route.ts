import { handle, jsonError } from "@/lib/server/http";
import { getRuntime } from "@/lib/server/runtime";

/** Keeps a picture that was made, but doesn't show everybody who was asked for. */
export function POST(_request: Request, { params }: RouteContext<"/api/jobs/[id]/accept">) {
  return handle(async () => {
    const job = getRuntime().jobs.accept((await params).id);
    return job ? Response.json(job) : jsonError(404, "The studio has no record of this request.");
  });
}
