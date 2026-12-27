import { Studio } from "@/components/Studio";
import { getRuntime } from "@/lib/server/runtime";

// History must be read on every visit, never at build time.
export const dynamic = "force-dynamic";

export default async function Page() {
  const { jobs, live, local } = getRuntime();
  const liveSetup = process.env.AZULEJO_LAUNCH_SECRET
    ? "To use MuAPI Cloud, add your key in Settings."
    : "To use MuAPI Cloud, add MUAPI_API_KEY to .env.local and restart the app.";
  return <Studio initial={jobs.list(24)} liveSetup={live.available ? null : liveSetup} initialLocal={local ? await local.view() : null} />;
}
