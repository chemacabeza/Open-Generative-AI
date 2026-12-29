import { NextResponse, type NextRequest } from "next/server";
import { hasLaunchSecret, isLocalRequest } from "./lib/server/localOnly";

export function proxy(request: NextRequest) {
  if (isLocalRequest(request.headers) && hasLaunchSecret(request.headers, process.env.AZULEJO_LAUNCH_SECRET)) return NextResponse.next();
  return NextResponse.json({ error: "This studio only answers pages on this computer." }, { status: 403 });
}
