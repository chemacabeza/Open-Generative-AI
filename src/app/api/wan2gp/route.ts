import type { NextRequest } from "next/server";
import { handle, jsonError } from "@/lib/server/http";
import { getRuntime } from "@/lib/server/runtime";

export const dynamic = "force-dynamic";

export const GET = () => handle(async () => Response.json(await getRuntime().wan2gp.view()));

/** Where Wan2GP is. */
export const PUT = (request: NextRequest) =>
  handle(async () => {
    if (!request.headers.get("content-type")?.startsWith("application/json")) return jsonError(415, "Send the request as JSON.");
    const { wan2gp } = getRuntime();
    wan2gp.configure(await request.json().catch(() => null));
    return Response.json(await wan2gp.view());
  });
