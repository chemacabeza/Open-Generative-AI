import { JobConflict, JobGone } from "./jobService";
import { ValidationError } from "./validation";

export const jsonError = (status: number, error: string) => Response.json({ error }, { status });

/** Turns known errors into clear answers and hides the details of unknown ones. */
export async function handle(work: () => Response | Promise<Response>): Promise<Response> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ValidationError) return jsonError(400, error.message);
    if (error instanceof JobConflict) return jsonError(409, error.message);
    if (error instanceof JobGone) return jsonError(410, error.message);
    console.error("[azulejo] request failed:", error instanceof Error ? error.message : "unknown error");
    return jsonError(500, "Something went wrong in the studio server.");
  }
}
