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
}

export const pictureUrl = (model: number, { id, here }: { id: number; here: string | null }) => `/api/previews/file?model=${model}&image=${id}&v=${here ?? ""}`;
