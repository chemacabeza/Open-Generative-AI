/** What the page and the server both know about pictures of published LoRAs. */

export interface PreviewImage {
  id: number;
  versionId: number;
  /** The picture as it was posted, on Civitai. */
  original: string;
  /** Its page there. */
  page: string;
  width: number;
  height: number;
  prompt: string | null;
  negative: string | null;
  /** Other settings that Civitai knows, such as the sampler. */
  details: [name: string, value: string][];
  createdAt: string | null;
  /** Changes with the content, so that a browser can keep the picture. Null when it isn't here. */
  here: string | null;
  /** The picture that has the same content and is stored for both. */
  sameAs: number | null;
  /** Why it couldn't be downloaded. */
  problem: string | null;
}

export interface PreviewVersion {
  id: number;
  name: string;
  baseModel: string;
  words: string[];
}

export interface PreviewModel {
  id: number;
  name: string;
  folder: string;
  url: string;
  creator: string;
  versions: PreviewVersion[];
  /** What its creator recommends, if the description says so. */
  strength: number | null;
  cover: { id: number; here: string } | null;
  /** The user chose that cover. Otherwise it is the first picture. */
  changed: boolean;
  images: number;
  /** Pictures on this computer, with those that are the same as another. */
  here: number;
  bytes: number;
  problems: number;
  /** Why its pictures aren't imported. */
  blocked: string | null;
  checkedAt: number;
}

export interface PreviewGallery extends PreviewModel {
  path: string;
  subject: string;
  pictures: PreviewImage[];
}

/** How a LoRA file was recognized: its whole content, or its weights under other notes. */
export interface PreviewMatch {
  model: number;
  version: number;
  by: "sha256" | "weights";
}

export interface PreviewState {
  folder: string;
  creator: string;
  /** When the whole profile was last read. */
  syncedAt: number | null;
  auto: boolean;
  problem: string | null;
  task: { label: string; done: number; total: number; bytes: number } | null;
  waiting: number;
  problems: string[];
  models: PreviewModel[];
  /** By the SHA-256 of a LoRA file on this computer. */
  matches: Record<string, PreviewMatch>;
  /** Covers from the user's own files, by the SHA-256 of the LoRA. The value changes with the picture. */
  covers: Record<string, string>;
  /** The Google Photos album that the user linked to a LoRA, by the SHA-256 of the LoRA. */
  albums?: Record<string, string>;
}

export const pictureUrl = (model: number, { id, here }: { id: number; here: string | null }) => `/api/previews/file?model=${model}&image=${id}&v=${here ?? ""}`;

/** The picture that stands for a LoRA: the user's own, the one of its published model, or the one next to its file. */
export function coverUrl({ sha256, preview }: { sha256: string; preview: boolean }, previews: PreviewState | null): string | null {
  const own = previews?.covers[sha256];
  if (own) return `/api/previews/file?lora=${sha256}&v=${own}`;
  const match = previews?.matches[sha256];
  const model = match && previews!.models.find(({ id }) => id === match.model);
  if (model?.cover) return pictureUrl(model.id, model.cover);
  return preview ? `/api/local/loras/${sha256}/preview` : null;
}
