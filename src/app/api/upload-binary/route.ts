import { handle } from "@/lib/server/http";
import { getRuntime } from "@/lib/server/runtime";

export const dynamic = "force-dynamic";
export const POST = (request: Request) => handle(() => getRuntime().cloud.upload(request));
