import { handle, jsonError } from "@/lib/server/http";
import { readGpu } from "@/lib/server/local/gpu";
import { getRuntime } from "@/lib/server/runtime";

export const dynamic = "force-dynamic";

export const GET = () => handle(async () => (getRuntime().local ? Response.json(await readGpu()) : jsonError(404, "Local AI is part of the desktop app.")));
