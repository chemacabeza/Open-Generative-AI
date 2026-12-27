import { knownStatus } from "./errors";

export const jsonError = (status: number, error: string) => Response.json({ error }, { status });

/** Turns known errors into clear answers and hides the details of unknown ones. */
export async function handle(work: () => Response | Promise<Response>): Promise<Response> {
  try {
    return await work();
  } catch (error) {
    const status = knownStatus(error);
    if (status !== null) return jsonError(status, (error as Error).message);
    console.error("[azulejo] request failed:", error instanceof Error ? error.message : "unknown error");
    return jsonError(500, "Something went wrong in the studio server.");
  }
}
