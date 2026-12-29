import type { NextRequest } from "next/server";
import { handle } from "@/lib/server/http";
import { getRuntime } from "@/lib/server/runtime";

export const dynamic = "force-dynamic";

const kindOf = (request: NextRequest) => request.nextUrl.searchParams.get("kind");

export const GET = (request: NextRequest) => handle(() => Response.json(getRuntime().presets.list(kindOf(request))));

export const POST = (request: NextRequest) =>
  handle(async () => {
    const { name, value } = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    return Response.json(getRuntime().presets.save(kindOf(request), name, value));
  });

export const DELETE = (request: NextRequest) =>
  handle(async () => Response.json(getRuntime().presets.remove(kindOf(request), ((await request.json().catch(() => null)) as { id?: unknown } | null)?.id)));
