import { Studio } from "@/components/Studio";
import { getRuntime } from "@/lib/server/runtime";

// History must be read on every visit, never at build time.
export const dynamic = "force-dynamic";

export default function Page() {
  const { jobs, live } = getRuntime();
  return <Studio initial={jobs.list(24)} liveAvailable={live.available} />;
}
