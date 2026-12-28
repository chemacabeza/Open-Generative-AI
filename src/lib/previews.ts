/** What the page and the server both know about pictures of published LoRAs. */
import type { Source } from "./prompts";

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
  /** Words that aren't from Civitai: seen by the vision model here, or written by the user. */
  suggested?: { prompt: string; source: Source } | null;
  /** The user's heart. Missing where there is no Prompt Gallery. */
  favorite?: boolean;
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
  /** The same without repeated ones. */
  unique: number;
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

/** A LoRA that isn't the published file, but shows the same person. It has her pictures, and nothing else of the published one. */
export interface PreviewKin {
  model: number;
  /** It was trained here from her pictures, it learned the same as her published LoRA, or the user said so. */
  by: "training" | "likeness" | "chosen";
}

/** An album that the user linked to a LoRA: her name, the photographs from it on this computer, and the best of them. */
export interface Shelf {
  album: string;
  name: string;
  photos: number;
  cover: string | null;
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
  /** Other LoRAs of the same people, by SHA-256. */
  kin: Record<string, PreviewKin>;
  /** LoRAs are being compared with each other. */
  comparing: boolean;
  /** Covers from the user's own files, by the SHA-256 of the LoRA. The value changes with the picture. */
  covers: Record<string, string>;
  /** The Google Photos album that the user linked to a LoRA, by the SHA-256 of the LoRA. */
  albums?: Record<string, string>;
  /** What those albums say about the person, by the SHA-256 of the LoRA. */
  shelf?: Record<string, Shelf>;
  /** The strength at which a LoRA trained here did best in its tests. */
  tested?: Record<string, number>;
  /** How alike the face was in those tests at best, from 0 to 1. */
  likeness?: Record<string, number>;
  /** The words that a LoRA trained here was trained with. */
  triggers?: Record<string, string>;
  /** In how many images of the history each LoRA was used. */
  used?: Record<string, number>;
}

export const pictureUrl = (model: number, { id, here }: { id: number; here: string | null }) => `/api/previews/file?model=${model}&image=${id}&v=${here ?? ""}`;

/** The same picture for a card: smaller, and cut to a portrait around what matters. */
export const smallUrl = (url: string) => (url.startsWith("/api/previews/file?") ? `${url}&small=1` : url);

/** The published model whose pictures belong to this LoRA. */
export const modelOf = (sha256: string, previews: PreviewState | null) => previews?.matches[sha256]?.model ?? previews?.kin[sha256]?.model ?? null;

/** The picture that stands for a LoRA: the user's own, the one of the person it shows, or the one next to its file. */
export function coverUrl({ sha256, preview }: { sha256: string; preview: boolean }, previews: PreviewState | null): string | null {
  const person = modelOf(sha256, previews);
  // Every LoRA of a person shows the same cover, whichever of them it was chosen for.
  const holder = previews?.covers[sha256] ? sha256 : person === null ? undefined : Object.keys(previews!.covers).find((each) => modelOf(each, previews) === person);
  if (holder) return `/api/previews/file?lora=${holder}&v=${previews!.covers[holder]}`;
  const model = person === null ? undefined : previews!.models.find(({ id }) => id === person);
  if (model?.cover) return pictureUrl(model.id, model.cover);
  const album = previews?.shelf?.[sha256]?.cover;
  if (album) return album;
  return preview ? `/api/local/loras/${sha256}/preview` : null;
}
