import type { CharacterSort, Family } from "@/lib/models";
import type { PreviewModel, PreviewState } from "@/lib/previews";
import type { Shown } from "./describe";

/** What a file is, seen from the character. */
export type VersionKind = "trained" | "original" | "other";
export const VERSION_KIND: Record<VersionKind, string> = { trained: "Locally trained version", original: "Original Civitai version", other: "Other version" };
export const kindOf = ({ kin, model }: Shown): VersionKind => (kin === "training" ? "trained" : model && !kin ? "original" : "other");

/** Everything on this computer that shows one person, or one LoRA that shows nobody known. */
export interface Character {
  /** Stays the same when files are added, moved or renamed. */
  key: string;
  name: string;
  /** Null for a style, and for a file nobody could be found for. */
  model: PreviewModel | null;
  versions: Shown[];
}

/**
 * One entry per character. Files belong together only when they were recognized as the same published model:
 * by their content, by the training they came from, by their weights, or because the user said so.
 * A shared name never joins anyone.
 */
export function charactersOf(loras: readonly Shown[]): Character[] {
  const all = new Map<string, Character>();
  for (const lora of loras) {
    const key = lora.model ? `person-${lora.model.id}` : `lora-${lora.sha256}`;
    const known = all.get(key);
    if (known) known.versions.push(lora);
    else all.set(key, { key, name: lora.person ?? lora.label, model: lora.model, versions: [lora] });
  }
  return [...all.values()];
}

/** Below this, a LoRA trained here isn't alike enough to go before the published one. */
const ALIKE = 0.5;

export interface Choice {
  lora: Shown;
  /** The user chose it. Otherwise it is the automatic one. */
  chosen: boolean;
  why: string;
}

/** The version to use: the user's, or the best that works with the checkpoint. */
export function versionFor({ key, versions }: Character, family: Family | undefined, saved: Readonly<Record<string, string>>, previews: PreviewState | null): Choice {
  const wanted = versions.find(({ sha256 }) => sha256 === saved[key]);
  if (wanted) return { lora: wanted, chosen: true, why: "You chose this version." };
  const working = versions.filter((each) => each.family === family);
  const pool = working.length > 0 ? working : versions;
  const likeness = (lora: Shown) => previews?.likeness?.[lora.sha256];
  const place = (lora: Shown) => {
    const kind = kindOf(lora);
    if (kind === "trained") return (likeness(lora) ?? 0) >= ALIKE ? 0 : 3;
    return (kind === "original" ? 1 : 2) + (lora.family === "sd1" ? 0.5 : 0);
  };
  const lora = [...pool].sort((a, b) => place(a) - place(b) || (likeness(b) ?? 0) - (likeness(a) ?? 0) || b.modified - a.modified || a.sha256.localeCompare(b.sha256))[0];
  const kind = kindOf(lora);
  const score = likeness(lora);
  return { lora, chosen: false, why: kind === "trained" && score !== undefined ? `Trained here. Likeness ${score.toFixed(2)} in its tests.` : kind === "original" ? "The published LoRA of this character." : "The only version that works here." };
}

/** "Locally trained version (aaju_sdxl_v1)". */
export const versionLabel = (lora: Shown) => `${VERSION_KIND[kindOf(lora)]} (${lora.label})`;

const text = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
export function sortCharacters(all: readonly Character[], sort: CharacterSort, { previews, family, favorites }: { previews: PreviewState | null; family: Family | undefined; favorites: readonly string[] }): Character[] {
  const most = (values: Record<string, number> | undefined, { versions }: Character) => Math.max(0, ...versions.map(({ sha256 }) => values?.[sha256] ?? 0));
  const used = ({ versions }: Character) => versions.reduce((sum, { sha256 }) => sum + (previews?.used?.[sha256] ?? 0), 0);
  const photographs = ({ model }: Character) => model?.unique ?? 0;
  /** What works comes first, then people before styles, then favorites and the best results. */
  const worth = (each: Character) => (each.versions.some((lora) => !family || lora.family === family) ? 1000 : 0) + (each.model && each.name ? 100 * Number(photographs(each) > 0 && most(previews?.likeness, each) > 0) : 0) + 50 * Number(each.versions.some(({ sha256 }) => favorites.includes(sha256))) + 10 * most(previews?.likeness, each) + Math.min(photographs(each), 20) / 10;
  const value: Record<CharacterSort, (each: Character) => number> = {
    recommended: worth,
    name: () => 0,
    used,
    newest: ({ versions }) => Math.max(...versions.map(({ modified }) => modified)),
    results: (each) => most(previews?.likeness, each),
    photographs,
  };
  const values = new Map(all.map((each) => [each, value[sort](each)]));
  return [...all].sort((a, b) => values.get(b)! - values.get(a)! || text.compare(a.name, b.name) || a.key.localeCompare(b.key));
}

export const FILTERS = { all: "All Characters", civitai: "Civitai", google: "Google Photos", trained: "Locally Trained", favorites: "Favorites", recent: "Recently Used", selected: "Selected" } as const;
export type Filter = Exclude<keyof typeof FILTERS, "google">;

export function filtered(all: readonly Character[], filter: Filter, { favorites, recent, selected }: { favorites: readonly string[]; recent: readonly string[]; selected: readonly string[] }): Character[] {
  const some = (list: readonly string[]) => (each: Character) => each.versions.some(({ sha256 }) => list.includes(sha256));
  if (filter === "recent") return [...new Set(recent.flatMap((sha256) => all.find((each) => each.versions.some((lora) => lora.sha256 === sha256)) ?? []))];
  const test: Record<Exclude<Filter, "recent">, (each: Character) => boolean> = {
    all: () => true,
    civitai: ({ model }) => model !== null,
    trained: ({ versions }) => versions.some((lora) => kindOf(lora) === "trained"),
    favorites: some(favorites),
    selected: some(selected),
  };
  return all.filter(test[filter]);
}
