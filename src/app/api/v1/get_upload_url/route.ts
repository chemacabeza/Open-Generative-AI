import { handle } from "@/lib/server/http";
import { getRuntime } from "@/lib/server/runtime";

export const dynamic = "force-dynamic";
/** The Design Agent's name for it. It hands the file over through /api/v1/upload-binary. */
export const GET = (request: Request) => handle(() => getRuntime().cloud.uploadAddress(request));
