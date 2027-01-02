// Shared by the browser and the server. Contains no secrets.
import type { MixState } from "./mixer";

export type Mode = "demo" | "local" | "live";

export interface ModelInfo {
  id: string;
  label: string;
  mode: Mode;
  ratios: readonly string[];
  /** Exact pixels per ratio, for models that run on this computer. */
  sizes?: Readonly<Record<string, readonly [number, number]>>;
  /** Local models only. */
  variant?: Variant;
  family?: Family;
}

export const MODE_LABEL: Record<Mode, string> = { demo: "Demo", local: "Local AI", live: "MuAPI Cloud" };

// Live IDs, endpoints and ratios come from https://api.muapi.ai/openapi.json
// (schemas NanoBananaRequest and GoogleImagen4), checked on 2026-12-26.
export const MODELS: readonly ModelInfo[] = [
  { id: "demo-print", label: "Demo print", mode: "demo", ratios: ["1:1", "4:3", "3:4", "3:2", "2:3", "16:9", "9:16"] },
  {
    id: "nano-banana",
    label: "Nano Banana",
    mode: "live",
    ratios: ["1:1", "4:3", "3:4", "3:2", "2:3", "5:4", "4:5", "16:9", "9:16", "21:9"],
  },
  { id: "google-imagen4-fast", label: "Imagen 4 Fast", mode: "live", ratios: ["1:1", "4:3", "3:4", "16:9", "9:16"] },
];

export type Family = "sd1" | "sdxl" | "flux";
export const FAMILY_LABEL: Record<Family, string> = { sd1: "Stable Diffusion 1.x", sdxl: "Stable Diffusion XL", flux: "FLUX.1" };

type Sizes = Readonly<Record<string, readonly [number, number]>>;
const SMALL: Sizes = { "1:1": [512, 512], "4:3": [768, 576], "3:4": [576, 768], "3:2": [768, 512], "2:3": [512, 768] };
const LARGE: Sizes = {
  "1:1": [1024, 1024], "4:3": [1152, 896], "3:4": [896, 1152], "3:2": [1216, 832], "2:3": [832, 1216], "16:9": [1344, 768], "9:16": [768, 1344],
};

/** How a model was trained to be used. Fast models need few steps and little guidance. */
export type Variant = "standard" | "lcm" | "lightning" | "turbo" | "turbo-merge" | "flux-schnell" | "flux-dev";

interface Preset {
  label: string;
  steps: number;
  guidance: number;
  samplers: readonly string[];
  scheduler?: string;
  /** False when the model has no use for things to avoid, which need guidance above 1. */
  negative: boolean;
}

const SAMPLERS = ["euler_a", "euler", "heun", "dpm2", "dpm++2m", "dpm++2m_sde", "lcm"] as const;
const first = (name: string) => [name, ...SAMPLERS.filter((each) => each !== name)];

/** Starting points from the engine's guides and the models' own cards. The first sampler is the default. */
export const PRESETS: Record<Variant, Preset> = {
  standard: { label: "", steps: 20, guidance: 7, samplers: first("euler_a"), negative: true },
  lcm: { label: "LCM", steps: 8, guidance: 1, samplers: first("lcm"), negative: false },
  lightning: { label: "Lightning", steps: 8, guidance: 1, samplers: first("euler"), scheduler: "sgm_uniform", negative: false },
  turbo: { label: "Turbo", steps: 4, guidance: 1, samplers: first("euler_a"), negative: false },
  "turbo-merge": { label: "Turbo", steps: 8, guidance: 2, samplers: first("dpm++2m_sde"), scheduler: "karras", negative: true },
  "flux-schnell": { label: "schnell", steps: 4, guidance: 1, samplers: ["euler"], negative: false },
  "flux-dev": { label: "dev", steps: 20, guidance: 3.5, samplers: ["euler"], negative: false },
};

/** Sizes each kind was trained around, all multiples of 64. */
export const sizesFor = (family: Family, variant: Variant): Sizes => (family === "sd1" || variant === "turbo" ? SMALL : LARGE);
export const kindLabel = ({ family, variant }: { family: Family; variant: Variant }) => [FAMILY_LABEL[family], PRESETS[variant].label].filter(Boolean).join(" ");

export const MAX_PROMPT_LENGTH = 2000;
export const EXAMPLE_PROMPT = "A cobalt sun above terracotta hills, ivory sky, hand-printed texture.";

export const modelsFor = (mode: Mode, models = MODELS) => models.filter((model) => model.mode === mode);
export const findModel = (id: string, models = MODELS) => models.find((model) => model.id === id);

/** Settings that only local models take. */
export interface LocalSettings {
  negativePrompt: string;
  steps: number;
  guidance: number;
  /** null asks for a random one; history shows the number that was used. */
  seed: number | null;
  /** Missing in history from before version 0.4, which always used the engine's default. */
  sampler?: string;
  /** In the order they are applied. */
  loras?: AppliedLora[];
  /** Starts from a picture instead of from nothing. */
  edit?: LocalEdit;
  /** Each of them is painted in a pass of her own, from left to right, after the scene. One alone only gets a pass for her face. */
  people?: MixPerson[];
  /** How many scenes may be made until one shows everybody. SCENE_TRIES.usual without it. */
  tries?: number;
  /** Takes the last traces of color out of the finished picture. */
  mono?: true;
  /** The choices in the LoRA Mixer that led to this, so that it can be opened there again. */
  mixer?: MixState;
  /** For an invented character: her face is painted once more at full detail. */
  face?: FacePass;
}

export interface FacePass {
  prompt: string;
  negative: string;
  /** How she looks, to tell whether an earlier picture still shows her. */
  who: string;
  /** The same for all pictures of one character, which makes her face alike in them. Null for another one each time. */
  seed: number | null;
  /** Begins with the face of her profile picture, so that she stays the same person. */
  keep: boolean;
  /** Begins with the face in this uploaded picture instead. */
  from?: string;
}

/** One person in a picture of several. */
export interface MixPerson {
  /** The SHA-256 of her LoRA, which is also in `loras`. */
  lora: string;
  name: string;
  /** For her alone, without the others. */
  prompt: string;
  /** For the pass over her face. */
  face: string;
  /** Other LoRAs that only she gets. */
  extras: string[];
}

/** Uploaded pictures, already in the size the model works in. */
export interface LocalEdit {
  image: string;
  /** White is painted again, black stays. Without one, everything changes. */
  mask?: string;
  /** How far it may move away from the picture. */
  strength: number;
}

/** One adapter as it was used. The hash decides which file that is; the rest says where it was published. */
export interface AppliedLora {
  sha256: string;
  name: string;
  strength: number;
  modelId: number | null;
  versionId: number | null;
  versionName: string | null;
  /** False keeps it in the form without using it. Never stored. */
  enabled?: boolean;
}

/** The app's own limits. The engine has none, but more or stronger adapters mostly spoil the image. */
export const LORA_LIMITS = { strength: [0.05, 2], step: 0.05, count: 8 } as const;

/** A scene that shows too many or too few people is made again, but not forever. */
export const SCENE_TRIES = { usual: 3, most: 5 } as const;

export const LOCAL_LIMITS = { steps: [1, 60], guidance: [1, 20], seed: [0, 4294967295], strength: [0.05, 1] } as const;
export const settingsFor = (variant: Variant): LocalSettings => {
  const { steps, guidance, samplers } = PRESETS[variant];
  return { negativePrompt: "", steps, guidance, seed: null, sampler: samplers[0] };
};
export const DEFAULT_LOCAL_SETTINGS = settingsFor("standard");

export interface ModelSource {
  repo: string;
  revision: string;
  file: string;
  sha256: string;
}

export interface LocalModel {
  id: string;
  name: string;
  path: string;
  family: Family;
  variant: Variant;
  size: number;
  /** Null until the file has been read once. */
  sha256: string | null;
  /** Where this app downloaded it from. */
  source: ModelSource | null;
  /** False when the file was moved, deleted or replaced after it was added. */
  available: boolean;
}

/** A file from the last scan. */
export interface FoundModel {
  id: number;
  name: string;
  path: string;
  size: number;
  family: Family | null;
  variant: Variant;
  /** Other paths with the same content. */
  copies: string[];
  /** Why it can't be used. */
  problem: string | null;
  added: boolean;
}

/** A LoRA adapter on this computer, checked and read in full. */
export interface LocalLora {
  sha256: string;
  name: string;
  path: string;
  family: Family;
  /** LoRA, LoHa or LoKr. */
  kind: string;
  size: number;
  /** Other paths with the same content. */
  copies: string[];
  /** Trigger words from the file, or from notes next to it. */
  words: string[];
  /** Whether there is a picture next to the file. */
  preview: boolean;
  /** When the file was last changed, in milliseconds. */
  modified: number;
}

/** LoRAs with strengths, saved under a name. */
export interface LoraMix {
  id: string;
  name: string;
  loras: AppliedLora[];
}

export const LORA_SORTS = { name: "Name A–Z", "name-desc": "Name Z–A", newest: "Newest", largest: "Largest" } as const;
export type LoraSort = keyof typeof LORA_SORTS;

export const CHARACTER_SORTS = { recommended: "Recommended", name: "Alphabetical", used: "Most used", newest: "Recently added", results: "Best training results", photographs: "Most photographs" } as const;
export type CharacterSort = keyof typeof CHARACTER_SORTS;

export const LORA_TILES = { small: "Small", medium: "Medium", large: "Large" } as const;
export type LoraTiles = keyof typeof LORA_TILES;

export interface LoraPrefs {
  view: "grid" | "list";
  /** How large the pictures are where LoRAs are chosen. */
  tiles: LoraTiles;
  sort: LoraSort;
  /** How characters are ordered where they are chosen. */
  order: CharacterSort;
  /** Shows every file as a card of its own, instead of one card per character. */
  individual: boolean;
  /** The version that the user chose for a character, by the character's key. Automatic without one. */
  versions: Record<string, string>;
  /** The strength that the user set for a LoRA, by its SHA-256. The recommended one without it. */
  strengths: Record<string, number>;
  /** SHA-256 of each favorite. */
  favorites: string[];
  mixes: LoraMix[];
}

export interface GpuStatus {
  name: string;
  /** Percent. */
  busy: number;
  usedMb: number;
  totalMb: number;
}

export interface LocalState {
  models: LocalModel[];
  /** The model chosen last, if it is still in the list. */
  selected: string | null;
  /** Null until the first scan. */
  found: FoundModel[] | null;
  loras: LocalLora[];
  loraPrefs: LoraPrefs;
  /** Adapters from the last scan that are still being read. */
  checking: number;
  /** Where a scan looks. "missing" is a folder that should be there, such as one on a drive that isn't connected. */
  folders: { path: string; custom: boolean; missing: boolean }[];
  downloads: DownloadView[];
  /** How many downloads run together. */
  atOnce: number;
  /** Bytes per second of all downloads, when it was last measured. */
  downloadSpeed: number | null;
  /** Where LoRAs are saved. */
  downloadFolder: Folder;
  /** Where checkpoints are saved. */
  modelFolder: Folder;
  /** Whether a Hugging Face token is set. The token itself never leaves the server. */
  hubToken: boolean;
  /** Whether a Civitai API key is set. */
  civitaiKey: boolean;
  devices: { id: string; name: string }[];
  /** "auto", or a device ID. */
  device: string;
  /** The device that "auto" stands for. */
  automatic: string;
  /** How pictures fit in a Mac's shared memory. Null on other computers. */
  memoryProfile: string | null;
  /** True in Demo Mode, where no model may run. */
  demo: boolean;
}

export interface Folder {
  path: string;
  /** Bytes that downloads may use. */
  free: number;
  writable: boolean;
  /** Why nothing can be saved there. */
  problem?: string | null;
}

export type DownloadStatus = "queued" | "downloading" | "verifying" | "paused" | "failed" | "done";

export interface DownloadView {
  id: string;
  kind: "model" | "lora";
  title: string;
  repo: string;
  revision: string;
  file: string;
  target: string;
  sha256: string;
  /** The file on this computer that is copied, if it isn't downloaded. */
  from: string | null;
  size: number;
  received: number;
  /** Bytes per second, while downloading. */
  speed: number;
  status: DownloadStatus;
  message: string | null;
  /** The finished model, or the adapter's hash. */
  model: string | null;
}

/** Limits for downloads at the same time. */
export const AT_ONCE = { min: 1, max: 4, usual: 2 } as const;

export const isActive = ({ status }: DownloadView) => status === "queued" || status === "downloading" || status === "verifying";

export interface HubResult {
  id: string;
  author: string;
  downloads: number;
  likes: number;
  updatedAt: string | null;
  gated: boolean;
  /** Has a file that could be a complete checkpoint. Opening the repository checks it properly. */
  likely: boolean;
  /** Marked as not for all audiences. */
  adult: boolean;
}

export interface HubPage {
  results: HubResult[];
  next: string | null;
}

export interface HubFile {
  path: string;
  size: number;
  sha256: string | null;
  /** "untested" has the right structure, but nobody has run this family in this app yet. */
  state: "ready" | "untested" | "unchecked" | "blocked";
  kind: string | null;
  /** Why it can't run, or what to know about it. */
  note: string | null;
  /** Graphics memory it probably needs, in bytes. */
  memory: number | null;
  family?: Family;
  variant?: Variant;
}

export interface HubRepo {
  id: string;
  author: string;
  url: string;
  revision: string;
  license: string;
  downloads: number;
  likes: number;
  updatedAt: string | null;
  gated: boolean;
  /** False when the files need access that this app doesn't have. */
  access: boolean;
  files: HubFile[];
}

/** What a download would do, shown before anything starts. */
export interface DownloadPlan {
  repo: string;
  revision: string;
  file: HubFile;
  license: string;
  folder: string;
  target: string;
  needed: number;
  free: number;
  /** Bytes that an earlier, unfinished download left there. */
  saved: number;
  problem: string | null;
  /** The name that an unrelated file already has, so this one gets another. */
  conflict: string | null;
  /** The same file, already on this computer. */
  existing: string | null;
  /** Whether it is already in the list of downloads. */
  started: boolean;
  /** Whether a copy from elsewhere can be checked and used, even if there is nowhere to download to. */
  importable: boolean;
}

export type ModelStyle = "photo" | "anime" | "art" | "architecture" | "landscape";

/** One file of a repository on Hugging Face, as it was last checked. */
export interface CatalogModel {
  name: string;
  repo: string;
  file: string;
  note: string | null;
  /** Suggested by the app itself, rather than found by a search. */
  recommended: boolean;
  /** "untested" has the right structure, but its family was never run in this app. "access" needs approval on Hugging Face. */
  state: "ready" | "untested" | "access" | "blocked";
  /** Why it can't run, or what to know about it. */
  reason: string | null;
  revision: string;
  size: number;
  sha256: string | null;
  license: string;
  kind: string | null;
  family: Family | null;
  variant: Variant | null;
  memory: number | null;
  /** From its name and tags. */
  styles: ModelStyle[];
  downloads: number;
  likes: number;
  updatedAt: string | null;
  gated: boolean;
  /** Which version of the checks decided its state. */
  checked: number;
  /** Set when another entry is the suggested one for the same model, or when another version is installed. */
  alternative: string | null;
  /** The same file, already on this computer. */
  existing: string | null;
}

export interface HubCatalogView {
  items: CatalogModel[];
  refreshedAt: number | null;
  /** What a search is doing now. */
  working: string | null;
  /** Whether files on this computer are still being compared with the list. */
  comparing: boolean;
  message: string | null;
}

/** What to look for. Everything is optional. */
export interface CatalogRequest {
  refresh?: unknown;
  family?: unknown;
  style?: unknown;
  query?: unknown;
  /** Results of a search on the page, to be checked. */
  repos?: unknown;
}

/** A file that the user chose, and that has the published content. */
export interface ImportOffer {
  id: string;
  path: string;
}

export const localModelInfo = ({ id, name, family, variant }: LocalModel): ModelInfo => {
  const sizes = sizesFor(family, variant);
  return { id, label: name, mode: "local", ratios: Object.keys(sizes), sizes, variant, family };
};

// ---------- Civitai ----------

export interface CivitaiFile {
  id: number;
  name: string;
  size: number;
  sha256: string | null;
  /** Why it can't be installed. */
  problem: string | null;
}

export interface CivitaiVersion {
  id: number;
  name: string;
  /** As Civitai states it. The installed file itself decides. */
  baseModel: string;
  family: Family | null;
  words: string[];
  publishedAt: string | null;
  files: CivitaiFile[];
  /** Why nothing of this version can be installed. */
  problem: string | null;
  /** No longer in Civitai's answer. */
  gone?: boolean;
}

export interface CivitaiModel {
  id: number;
  name: string;
  author: string;
  url: string;
  downloads: number;
  license: string;
  versions: CivitaiVersion[];
  /** Null until Civitai has been asked about it. */
  checkedAt: number | null;
  /** In the latest complete list of the creator's models. */
  listed: boolean;
  /** The version the user wants. */
  pinned: number | null;
  problem: string | null;
}

export interface CatalogView {
  creator: string | null;
  /** The file it was imported from. */
  source: string | null;
  refreshedAt: number | null;
  /** False when the last refresh stopped early, so newer things may be missing. */
  complete: boolean;
  message: string | null;
  models: CivitaiModel[];
  /** What a sync is doing now. */
  working: string | null;
  /** Folders that look like they hold LoRAs but aren't scanned. */
  suggested: { path: string; files: number }[];
}

export interface InstallItem {
  modelId: number;
  versionId: number;
  fileId: number;
  model: string;
  version: string;
  file: string;
  sha256: string;
  size: number;
  license: string;
  baseModel: string;
  note: string | null;
  /** A file that is already where this one would be saved. It is never replaced. */
  conflict: string | null;
}

/** Everything a batch would do, shown before the one approval. */
export interface InstallPlan {
  /** The checkpoint that decides what is compatible. */
  base: string;
  items: InstallItem[];
  /** Newer versions of adapters that are already here. */
  upgrades: InstallItem[];
  excluded: { modelId: number; model: string; version: string | null; reason: string }[];
  installed: number;
  /** Already approved and in the download list. */
  pending: number;
  /** Partial files stay in this folder too, so one drive needs all of the space. */
  folder: string;
  /** Free now, after earlier downloads and the space that is always kept free. */
  free: number;
  writable: boolean;
  key: "ready" | "missing" | "refused";
}
