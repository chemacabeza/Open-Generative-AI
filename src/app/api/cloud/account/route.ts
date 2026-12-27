import { handle, jsonError } from "@/lib/server/http";
import { getRuntime } from "@/lib/server/runtime";

export const dynamic = "force-dynamic";

/** What is left on the MuAPI account. Reading it is free. */
export const GET = () =>
  handle(async () => {
    const { live } = getRuntime();
    if (!live.balance) return jsonError(404, "MuAPI Cloud isn't set up.");
    const balance = await live.balance();
    return balance === null ? jsonError(502, "MuAPI didn't say what is left on your account.") : Response.json({ balance });
  });
