import { Studio } from "@/components/Studio";
import { headers } from "next/headers";
import { BROWSER_HEADER } from "@/lib/server/localOnly";
import type { Section } from "@/lib/sections";
import { getRuntime } from "@/lib/server/runtime";

/** How to set up MuAPI Cloud, or null when it is ready. */
export function liveSetup(): string | null {
  if (getRuntime().live.available) return null;
  return process.env.AZULEJO_LAUNCH_SECRET
    ? "To use MuAPI Cloud, add your key in Settings."
    : `To use MuAPI Cloud, add MUAPI_API_KEY to ${process.env.AZULEJO_KEY_FILE || ".env.local"} and restart the app.`;
}

/** Every address shows the same studio. Only the section it opens with differs. */
export async function studioPage(home: Section) {
  const { jobs, local } = getRuntime();
  const inBrowser = !process.env.AZULEJO_LAUNCH_SECRET || (await headers()).has(BROWSER_HEADER); // the desktop app sets a secret at every launch
  return <Studio home={home} initial={jobs.list(24)} liveSetup={liveSetup()} inBrowser={inBrowser} initialLocal={local ? await local.view() : null} />;
}
