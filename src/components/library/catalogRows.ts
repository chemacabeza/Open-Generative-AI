import { RECOMMENDED } from "@/lib/recommended";
import type { CatalogModel, DownloadView, LocalModel, LocalState, ModelStyle } from "@/lib/models";

/** What the user looks for among the found models. */
export interface Filters {
  text: string;
  family: string;
  style: ModelStyle | "";
  size: keyof typeof SIZES;
  show: keyof typeof SHOW;
  sort: keyof typeof SORTS;
  /** Only models that probably fit the graphics memory. */
  fits: boolean;
  /** Also older versions and copies of the suggested models. */
  versions: boolean;
}

export const NO_FILTERS: Filters = { text: "", family: "", style: "", size: "any", show: "compatible", sort: "suggested", fits: false, versions: false };

const named = (pattern: RegExp) => ({ repo, file }: CatalogModel) => pattern.test(`${repo} ${file}`);
const fast = ({ variant }: CatalogModel) => variant !== null && !["standard", "flux-dev", "flux-schnell"].includes(variant);
export const FAMILIES: Record<string, { label: string; has: (item: CatalogModel) => boolean }> = {
  sd1: { label: "Stable Diffusion 1.5", has: ({ family }) => family === "sd1" },
  sd2: { label: "Stable Diffusion 2.1", has: named(/stable[-_ ]?diffusion[-_ ]?(v?2|2-1)|sd-turbo|v2-1_/i) },
  sdxl: { label: "Stable Diffusion XL", has: ({ family }) => family === "sdxl" },
  "sdxl-fast": { label: "SDXL Turbo and Lightning", has: (item) => item.family === "sdxl" && fast(item) },
  flux: { label: "FLUX.1", has: (item) => item.family === "flux" || named(/flux/i)(item) },
  dreamshaper: { label: "DreamShaper", has: named(/dream[-_ ]?shaper/i) },
  juggernaut: { label: "Juggernaut XL", has: named(/juggernaut/i) },
  realvis: { label: "RealVisXL", has: named(/realvis/i) },
  realistic: { label: "Realistic Vision", has: named(/realistic[-_ ]?vision/i) },
  animagine: { label: "Animagine XL", has: named(/animagine/i) },
  playground: { label: "Playground", has: named(/playground/i) },
};
/** What to ask Hugging Face for a family of the list above. */
export const searchFor = (family: string) => (family === "" ? {} : family === "sd1" || family === "sdxl" || family === "flux" ? { family } : family === "sdxl-fast" ? { family: "sdxl", query: "turbo" } : { query: { sd2: "stable-diffusion-2", dreamshaper: "dreamshaper", juggernaut: "juggernaut", realvis: "realvis", realistic: "realistic vision", animagine: "animagine", playground: "playground" }[family] });

export const STYLES: Record<ModelStyle, string> = { photo: "Photorealistic", anime: "Anime", art: "Artistic", architecture: "Architecture", landscape: "Landscapes" };
export const SIZES = { any: ["Any size", 0, Infinity], small: ["Up to 3 GB", 0, 3e9], medium: ["3 to 8 GB", 3e9, 8e9], large: ["Over 8 GB", 8e9, Infinity] } as const;
export const SORTS = { suggested: "Suggested", downloads: "Most downloaded", updated: "Recently updated", name: "Name", size: "File size" } as const;
export const SHOW = { compatible: "All compatible", available: "Available to download", downloading: "Downloading", installed: "Already installed", access: "Needs access", blocked: "Can’t run here", all: "Everything" } as const;

export interface Row {
  item: CatalogModel;
  model: LocalModel | undefined;
  download: DownloadView | undefined;
  /** Can be started now, on its own. */
  open: boolean;
  /** Is part of "all": tried architecture, and one file per distinct model. */
  suggested: boolean;
}

export const rowsOf = (items: readonly CatalogModel[], { models, downloads }: LocalState): Row[] =>
  items.map((item) => {
    const same = (sha256: string | null | undefined) => item.sha256 !== null && sha256 === item.sha256;
    const model = models.find(({ available, sha256, source }) => available && (same(sha256) || same(source?.sha256)));
    const download = model ? undefined : downloads.find(({ status, sha256 }) => status !== "done" && same(sha256));
    const open = (item.state === "ready" || item.state === "untested") && !model && !download;
    return { item, model, download, open, suggested: open && item.state === "ready" && !item.alternative };
  });

const placeOf = ({ repo, recommended }: CatalogModel) => (recommended ? RECOMMENDED.findIndex((each) => each.repo === repo) : RECOMMENDED.length);

/** Null when the memory of the graphics card or the model isn't known. */
export const fitsIn = (item: CatalogModel, memory: number | null) => (memory === null || item.memory === null ? null : item.memory <= memory);

export function filterRows(rows: readonly Row[], { text, family, style, size, show, sort, fits, versions }: Filters, memory: number | null) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const [, from, to] = SIZES[size];
  const visible = rows.filter(({ item, model, download, open }) => {
    const { state } = item;
    if (!versions && item.alternative && !model && !download) return false;
    if (show === "compatible" ? state !== "ready" && state !== "untested" : show === "available" ? !open : show === "downloading" ? !download : show === "installed" ? !model : show !== "all" && state !== show) return false;
    if (family && !FAMILIES[family].has(item)) return false;
    if (style && !item.styles.includes(style)) return false;
    if (item.size < from || item.size > to || (fits && fitsIn(item, memory) !== true)) return false;
    const about = `${item.name} ${item.repo} ${item.file}`.toLowerCase();
    return words.every((word) => about.includes(word));
  });
  const order: Record<keyof typeof SORTS, (a: Row, b: Row) => number> = {
    suggested: (a, b) => placeOf(a.item) - placeOf(b.item) || b.item.downloads - a.item.downloads,
    downloads: (a, b) => b.item.downloads - a.item.downloads,
    updated: (a, b) => (b.item.updatedAt ?? "").localeCompare(a.item.updatedAt ?? ""),
    name: (a, b) => a.item.name.localeCompare(b.item.name),
    size: (a, b) => a.item.size - b.item.size,
  };
  return visible.sort(order[sort]);
}

export interface Counts {
  installed: number;
  downloading: number;
  available: number;
  access: number;
  blocked: number;
}

/** Installed and downloading count everything in the app, also what isn't in this list. */
export const countsOf = (rows: readonly Row[], { models, downloads }: LocalState): Counts => ({
  installed: models.filter(({ available }) => available).length,
  downloading: downloads.filter(({ kind, status }) => kind === "model" && status !== "done").length,
  available: rows.filter(({ suggested }) => suggested).length,
  access: rows.filter(({ item, model }) => item.state === "access" && !model).length,
  blocked: rows.filter(({ item }) => item.state === "blocked").length,
});

export const sizeOf = (rows: readonly Row[]) => rows.reduce((sum, { item }) => sum + (item.existing ? 0 : item.size), 0);
