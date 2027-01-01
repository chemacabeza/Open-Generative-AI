import type { NextRequest } from "next/server";
import { handle, jsonError } from "@/lib/server/http";
import { getRuntime } from "@/lib/server/runtime";

export const dynamic = "force-dynamic";

export const GET = () => handle(async () => Response.json(await getRuntime().fooocus.view()));

/** {"action": "start" | "stop" | "restart" | "models"} */
export const POST = (request: NextRequest) =>
  handle(async () => {
    if (!request.headers.get("content-type")?.startsWith("application/json")) return jsonError(415, "Send the request as JSON.");
    const body = (await request.json().catch(() => null)) as { action?: unknown } | null;
    return Response.json(await getRuntime().fooocus.act(body?.action));
  });
