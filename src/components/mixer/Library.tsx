import { useState } from "react";
import { KIND_LABEL, type Kind } from "@/lib/mixer";
import { FAMILY_LABEL } from "@/lib/models";
import type { Woman } from "@/lib/women";
import type { Shown } from "../library/describe";
import { FIELD } from "../library/shared";
import { LoraPicture } from "../LoraPicture";
import { Portrait } from "../women/Portraits";
import { nameOfLora } from "./Chooser";
import { dragged } from "./parts";

export type Shelf = "all" | Kind | "favorites" | "recent";
const LABEL: Record<Shelf, string> = { all: "All LoRAs", ...KIND_LABEL, favorites: "Favorites", recent: "Recently used" };
const ORDER: Shelf[] = ["all", "women", "characters", "clothing", "hair", "makeup", "accessories", "photography", "poses", "expressions", "style", "background", "architecture", "lighting", "details", "realism", "effects", "other", "favorites", "recent"];
const TILES = { small: ["S", "grid-cols-3"], medium: ["M", "grid-cols-2"], large: ["L", "grid-cols-1"] } as const;
type Tiles = keyof typeof TILES;

interface Props {
  women: readonly Woman[];
  /** LoRAs that show nobody in Women Studio, with what they seem to be for. */
  others: readonly { lora: Shown; kind: Kind }[];
  /** SHA-256 of files. */
  favorites: readonly string[];
  recent: readonly string[];
  /** Women and LoRAs in the mix, in the order of their places. */
  people: readonly string[];
  extras: readonly string[];
  /** The version chosen for a woman, by her ID. */
  versions: Readonly<Record<string, string | null>>;
  shelf: Shelf;
  query: string;
  onShelf: (shelf: Shelf) => void;
  onQuery: (query: string) => void;
  onWoman: (woman: Woman) => void;
  onLora: (lora: Shown, kind: Kind) => void;
  onVersion: (woman: Woman, sha256: string | null) => void;
  /** Why a click would choose for a certain place, or null. */
  hint: string | null;
  /** Whether file names and versions are shown. */
  technical: boolean;
}

/** One photographic card per person, and one for every other LoRA. */
export function Library({ women, others, favorites, recent, people, extras, versions, shelf, query, onShelf, onQuery, onWoman, onLora, onVersion, hint, technical }: Props) {
  const [tiles, setTiles] = useState<Tiles>("medium");
  const within = (each: Shelf, kind: Kind, files: readonly string[], favorite: boolean) =>
    each === "all" || each === kind || (each === "favorites" && (favorite || files.some((sha256) => favorites.includes(sha256)))) || (each === "recent" && files.some((sha256) => recent.includes(sha256)));
  const filesOf = (woman: Woman) => woman.loras.map(({ sha256 }) => sha256);
  const count = (each: Shelf) => women.filter((woman) => within(each, "women", filesOf(woman), woman.favorite)).length + others.filter(({ lora, kind }) => within(each, kind, [lora.sha256], false)).length;
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (text: string) => words.every((word) => text.toLowerCase().includes(word));
  const shownWomen = women.filter((woman) => within(shelf, "women", filesOf(woman), woman.favorite) && matches([woman.name, ...woman.loras.map(({ name }) => name)].join(" ")));
  const shownOthers = others.filter(({ lora, kind }) => within(shelf, kind, [lora.sha256], false) && matches([lora.name, lora.person, lora.published, ...lora.allWords].join(" ")));
  const card = (on: boolean) => `group relative overflow-hidden rounded-xl border bg-card transition duration-200 ${on ? "border-cobalt ring-2 ring-cobalt" : "border-line hover:border-cobalt"}`;
  const badge = (text: string | number) => <span aria-hidden className="absolute top-2 left-2 flex size-8 items-center justify-center rounded-full bg-cobalt font-semibold text-on-cobalt shadow">{text}</span>;
  return (
    <section aria-label="LoRA library" className="flex min-h-0 min-w-0 flex-col gap-3 rounded-2xl border border-line bg-card p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-display text-lg font-semibold">LoRA Library</h3>
        <div role="group" aria-label="Picture size" className="flex">
          {(Object.keys(TILES) as Tiles[]).map((each) => <button key={each} type="button" aria-pressed={tiles === each} aria-label={`${each} pictures`} className={`btn min-h-8 px-2.5 ${tiles === each ? "border-cobalt bg-wash text-cobalt-deep" : ""}`} onClick={() => setTiles(each)}>{TILES[each][0]}</button>)}
        </div>
      </div>
      <input type="search" aria-label="Search the library" placeholder="Search by name" className={`${FIELD} rounded-xl`} value={query} onChange={({ target }) => onQuery(target.value)} />
      <select aria-label="Category" className={`${FIELD} rounded-xl`} value={shelf} onChange={({ target }) => onShelf(target.value as Shelf)}>
        {ORDER.filter((each) => each === "all" || each === shelf || count(each) > 0).map((each) => <option key={each} value={each}>{LABEL[each]} ({count(each)})</option>)}
      </select>
      <p role="status" className="text-sm text-soft">{hint ?? "Click a photograph, or drag it to a place."}</p>
      {shownWomen.length + shownOthers.length === 0 && <p className="rounded-xl bg-wash p-4 text-sm">{words.length > 0 ? "Nothing has that name." : "There is nothing here yet."}</p>}
      <ul aria-label="LoRAs" className={`grid min-h-0 flex-1 auto-rows-max gap-2.5 overflow-y-auto p-1 max-xl:max-h-[34rem] ${TILES[tiles][1]} ${tiles === "large" ? "" : "max-xl:grid-cols-3 max-xl:sm:grid-cols-5"}`}>
        {shownWomen.map((woman) => {
          const at = people.indexOf(woman.id);
          return (
            <li key={woman.id} aria-label={woman.name} className={card(at >= 0)}>
              <button type="button" draggable onDragStart={dragged({ woman: woman.id })} aria-pressed={at >= 0} aria-label={`${at >= 0 ? "Remove" : "Select"} ${woman.name}`} title={woman.problem ?? undefined} disabled={woman.loras.length === 0} className="relative block w-full overflow-hidden text-left disabled:opacity-50" onClick={() => onWoman(woman)}>
                <Portrait woman={woman} className="aspect-[3/4] w-full transition duration-300 motion-safe:group-hover:scale-105" />
                <span className="absolute inset-x-0 bottom-0 truncate bg-linear-to-t from-black/75 to-transparent px-2.5 pt-8 pb-2 font-display font-semibold text-white">{woman.name}</span>
                {at >= 0 && badge(at + 1)}
              </button>
              {technical && woman.loras.length > 1 && tiles !== "small" && (
                <select aria-label={`Version of ${woman.name}`} className="min-h-9 w-full border-t border-line bg-card px-2 text-xs" value={versions[woman.id] ?? ""} onChange={({ target }) => onVersion(woman, target.value || null)}>
                  <option value="">Best version</option>
                  {woman.loras.map(({ sha256, name, family }) => <option key={sha256} value={sha256}>{name} ({FAMILY_LABEL[family]})</option>)}
                </select>
              )}
            </li>
          );
        })}
        {shownOthers.map(({ lora, kind }) => {
          const on = extras.includes(lora.sha256);
          const name = lora.person ?? nameOfLora(lora);
          return (
            <li key={lora.sha256} title={technical ? lora.name : undefined} aria-label={name} className={card(on)}>
              <button type="button" draggable={kind !== "characters"} onDragStart={dragged({ lora: lora.sha256 })} aria-pressed={on} aria-label={`${on ? "Remove" : "Select"} ${name}`} className="relative block w-full overflow-hidden text-left" onClick={() => onLora(lora, kind)}>
                <LoraPicture lora={lora} note className="aspect-[3/4] w-full" />
                <span className="absolute inset-x-0 bottom-0 bg-linear-to-t from-black/80 to-transparent px-2.5 pt-8 pb-2 text-white"><span className="block truncate text-sm font-semibold">{name}</span><span className="block truncate text-xs">{KIND_LABEL[kind]}</span></span>
                {on && badge("✓")}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
