/** What the page and the server both know about the Google Photos library. */

/** What Google answers to someone without an account who opens the link. */
export type LinkState = "waiting" | "open" | "sign-in" | "gone" | "unreachable";
export const LINK_STATE: Record<LinkState, string> = {
  waiting: "Not checked yet",
  open: "Opens for anyone with the link",
  "sign-in": "Asks for a Google sign-in",
  gone: "Expired, or no longer shared",
  unreachable: "Google couldn’t be reached",
};

/** What an album can be used for now. */
export type AlbumStatus = "training" | "trained" | "ready" | "dataset" | "import" | "association";
export const ALBUM_STATUS: Record<AlbumStatus, string> = { training: "Training", trained: "Trained", ready: "Ready to use", dataset: "Dataset ready", import: "Import required", association: "Needs association" };
/** "Hildur" for an album that is called "Example: Hildur". */
export const personOf = (name: string) => name.split(":").at(-1)!.trim() || name;

export interface PhotoAlbum {
  id: string;
  url: string;
  /** The user's name for it, or the title that Google shows. */
  name: string;
  title: string | null;
  description: string;
  state: LinkState;
  checkedAt: number | null;
  addedAt: number;
  favorite: boolean;
  /** SHA-256 of the LoRA it belongs to. */
  lora: string | null;
  /** The address of its cover on this computer, or null. */
  cover: string | null;
  /** The user chose that cover. */
  ownCover: boolean;
  status: AlbumStatus;
  /** Imported pictures. Google doesn't tell how many the album has. */
  images: string[];
}

export interface PhotoImage {
  sha256: string;
  name: string;
  width: number;
  height: number;
  size: number;
  addedAt: number;
  favorite: boolean;
  /** It was used as a reference picture. */
  reference: boolean;
  /** Google's rules for the picker limit what these may train. */
  origin: "file" | "picker";
  thumbnail: boolean;
  /** Null until it was looked at. */
  quality: { score: number; notes: string[]; print: string } | null;
}

export interface GoogleAccount {
  /** The studio has an OAuth client of the user's own. */
  configured: boolean;
  state: "off" | "connected" | "reconnect";
  /** Waiting for the user to choose pictures on Google's page. */
  picking: { url: string; album: string | null } | null;
}

export interface PhotosState {
  folder: string;
  problem: string | null;
  albums: PhotoAlbum[];
  images: PhotoImage[];
  /** Training datasets made from this library. */
  datasets: { id: string; images: number; approved: boolean }[];
  google: GoogleAccount;
  task: { label: string; done: number; total: number } | null;
  /** What the last import did. */
  result: ImportResult | null;
  problems: string[];
  bytes: number;
}

export interface ImportResult {
  added: number;
  duplicates: number;
  skipped: { name: string; reason: string }[];
}

export const photoUrl = (sha256: string) => `/api/photos/file?image=${sha256}`;
export const thumbUrl = ({ sha256, thumbnail }: PhotoImage) => (thumbnail ? `/api/photos/file?image=${sha256}&small=1` : photoUrl(sha256));

const LINK = /https:\/\/(?:photos\.app\.goo\.gl\/[A-Za-z0-9]{8,40}|photos\.google\.com\/(?:u\/\d\/)?(?:share|album|photo)\/[\w-]{10,300}(?:\/photo\/[\w-]{10,300})?(?:\?key=[\w-]{5,200})?)(?![\w/-])/g;

/** Every different Google Photos link in a text, in its order, and how often one was there again. */
export function linksIn(text: string): { links: string[]; repeated: number } {
  const all = text.replaceAll("https://", " https://").match(LINK) ?? []; // also links without a space between them
  const links = [...new Set(all)];
  return { links, repeated: all.length - links.length };
}
