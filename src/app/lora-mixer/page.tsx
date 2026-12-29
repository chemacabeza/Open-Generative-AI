import type { Metadata } from "next";
import { studioPage } from "../studioPage";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "LoRA Mixer · Open Generative AI" };

/** The same studio, opened at the LoRA Mixer. */
export default async function Page() {
  return studioPage("mixer");
}
