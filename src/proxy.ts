import { NextResponse, type NextRequest } from "next/server";
import { isLocalRequest } from "./lib/server/localOnly";

export function proxy(request: NextRequest) {
  if (isLocalRequest(request.headers)) return NextResponse.next();
  return NextResponse.json({ error: "This studio only answers pages on this computer." }, { status: 403 });
}
