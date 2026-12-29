import type { Metadata } from "next";
import { studioPage } from "../studioPage";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Women Studio · Open Generative AI" };

/** The same studio, opened at Women Studio. */
export default async function Page() {
  return studioPage("women");
}
