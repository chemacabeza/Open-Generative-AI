import { studioPage } from "./studioPage";

// History must be read on every visit, never at build time.
export const dynamic = "force-dynamic";

export default async function Page() {
  return studioPage("image");
}
