import type { DownloadView } from "./models";
import type { Slot } from "./mixer";

/** A LoRA that the LoRA Mixer proposes. The list is fixed and reviewed; nothing in it is downloaded before the user approves it. */
export interface Offer {
  id: string;
  slot: Slot;
  /** Short name, also for the file. */
  title: string;
  /** As its creator calls it. */
  name: string;
  author: string;
  /** What it is for. */
  use: string;
  url: string;
  base: string;
  license: string;
  strength: number;
  words: string[];
  note: string | null;
  size: number;
  sha256: string;
}
export interface OfferView extends Offer {
  /** How many example pictures there are. */
  pictures: number;
  source: "Civitai" | "Hugging Face";
  /** "approved" waits for the Civitai key. */
  state: "open" | "approved" | "started" | "installed";
  download: Pick<DownloadView, "id" | "status" | "received" | "size" | "speed" | "message"> | null;
}
export interface OffersView {
  items: OfferView[];
  folder: string;
  free: number;
  writable: boolean;
  key: "ready" | "missing" | "refused";
}
export const offerPicture = (id: string, at: number) => `/api/mixer/offers/${id}/${at}`;
/** Where each category is stored, inside the LoRA folder. */
export const OFFER_FOLDERS: Record<Slot, string> = { clothing: "Clothing", photography: "Photography-Style", background: "Background", lighting: "Lighting", pose: "Poses", accessories: "Accessories", other: "Additional" };
