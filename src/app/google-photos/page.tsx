import type { Metadata } from "next";
import { studioPage } from "../studioPage";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Google Photos · Azulejo Studio" };

/** The same studio, opened at the Google Photos library. */
export default async function Page() {
  return studioPage("photos");
}
