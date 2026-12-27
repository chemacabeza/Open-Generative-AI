import type { NextRequest } from "next/server";
import { tools } from "@/lib/cloud/catalog/payloads";
import { KIND_LABEL, type CloudKind } from "@/lib/cloud/tools";
import { jsonError } from "@/lib/server/http";

/** The models of the kinds that a page shows. Asks nobody. */
export function GET(request: NextRequest) {
  const kinds = (request.nextUrl.searchParams.get("kinds") ?? "").split(",");
  if (!kinds.every((kind) => kind in KIND_LABEL)) return jsonError(400, "That kind of model doesn't exist.");
  return Response.json(tools.filter(({ kind }) => kinds.includes(kind as CloudKind)));
}
