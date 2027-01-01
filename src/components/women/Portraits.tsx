/* eslint-disable @next/next/no-img-element -- local pictures need no optimizing */
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Woman } from "@/lib/women";
import { isCreated } from "@/lib/women";
import { flagsOf, linesOf } from "@/lib/profile";
import { filterWomen, filtersSet, NO_FILTER } from "@/lib/womenFilter";
import { FIELD } from "../library/shared";
import { Filters } from "./create/Filters";

/** Her cover, or her initial while there is none. */
export function Portrait({ woman, className = "", plain }: { woman: Pick<Woman, "name" | "cover">; className?: string; /** Without her initial, where a button takes its place. */ plain?: boolean }) {
  const [broken, setBroken] = useState<string | null>(null);
  if (!woman.cover || broken === woman.cover) return <span aria-hidden className={`flex items-center justify-center bg-wash font-display text-5xl text-cobalt ${className}`}>{plain ? "" : woman.name.slice(0, 1)}</span>;
  return <img src={woman.cover} alt="" loading="lazy" decoding="async" className={`bg-wash object-cover object-top ${className}`} onError={() => setBroken(woman.cover)} />;
}

/** For somebody without any picture. Nothing is made before this is pressed. */
export function FirstPicture({ woman, making, blocked, onQuick, className = "" }: { woman: Woman; making: boolean; blocked: boolean; onQuick: (woman: Woman) => void; className?: string }) {
  if (woman.cover || !isCreated(woman.id)) return null;
  return making
    ? <p role="status" className={`rounded-xl bg-black/60 px-3 py-2 text-center text-sm font-medium text-white ${className}`}>Making her picture…</p>
    : <button type="button" aria-label={`Generate Profile Picture: ${woman.name}`} disabled={blocked || woman.problem !== null} className={`btn btn-main h-auto rounded-xl px-3 py-2 text-sm leading-tight whitespace-normal shadow-lg ${className}`} onClick={() => onQuick(woman)}>Generate Profile Picture</button>;
}

interface Props {
  /** Whose pictures are being made now. */
  making: ReadonlySet<string>;
  women: readonly Woman[];
  selected: string | null;
  /** Why no picture can be started now. */
  blocked: boolean;
  onSelect: (woman: Woman) => void;
  onFavorite: (woman: Woman) => void;
  onGallery: (woman: Woman) => void;
  onQuick: (woman: Woman) => void;
  onEdit: (woman: Woman) => void;
  onAdd: () => void;
  notice: ReactNode;
}

export function Portraits({ making, women, selected, blocked, onSelect, onFavorite, onGallery, onQuick, onEdit, onAdd, notice }: Props) {
  const [filter, setFilter] = useState(NO_FILTER);
  const { favorites } = filter;
  const list = useRef<HTMLUListElement>(null);
  const here = selected !== null && women.some(({ id }) => id === selected);
  // Whoever is chosen is in sight, above all somebody who was just added. Only the list moves, never the page.
  useEffect(() => {
    const [box, card] = [list.current, list.current?.querySelector("[data-chosen]")];
    if (!box || !card) return;
    const [outer, inner] = [box.getBoundingClientRect(), card.getBoundingClientRect()];
    if (inner.top < outer.top || inner.bottom > outer.bottom) box.scrollTop += inner.top - outer.top - 8;
    if (inner.left < outer.left || inner.right > outer.right) box.scrollLeft += inner.left - outer.left - 8;
  }, [selected, here]);
  const wanted = filter.text.trim();
  const shown = filterWomen(women, filter);
  const tool = (woman: Woman, short: string, label: string, run: (woman: Woman) => void) => (
    <button type="button" title={label} aria-label={`${label}: ${woman.name}`} className="flex h-9 flex-1 items-center justify-center text-xs font-medium text-soft transition hover:bg-wash hover:text-cobalt" onClick={() => run(woman)}>
      {short}
    </button>
  );
  return (
    <section aria-label="Women" className="flex min-h-0 min-w-0 flex-col gap-3 rounded-2xl border border-line bg-card p-3">
      <button type="button" className="btn btn-main min-h-11 rounded-xl" onClick={onAdd}>+ Add Another Woman</button>
      {notice}
      <div className="flex gap-2">
        <input type="search" aria-label="Search by name" placeholder="Search by name" className={`${FIELD} rounded-xl`} value={filter.text} onChange={({ target }) => setFilter({ ...filter, text: target.value })} />
        <button type="button" aria-pressed={favorites} aria-label="Only favorites" title="Only favorites" className={`btn shrink-0 rounded-xl text-lg ${favorites ? "border-cobalt bg-wash text-cobalt-deep" : ""}`} onClick={() => setFilter({ ...filter, favorites: !favorites })}>{favorites ? "♥" : "♡"}</button>
      </div>
      <Filters women={women} filter={filter} onFilter={setFilter} />
      <p role="status" className="text-sm text-soft">{shown.length === women.length ? `${women.length} ${women.length === 1 ? "woman" : "women"}` : `${shown.length} of ${women.length} women`}</p>
      {shown.length === 0 && <p className="rounded-xl bg-wash p-4 text-sm leading-relaxed">{women.length === 0 ? "Nobody is here yet. Add a woman from one of your LoRAs." : filtersSet(filter) > 0 ? "Nobody fits all of these filters. Take one away to see more." : favorites && !wanted ? "You have no favorites yet. Tap the heart on a portrait." : "Nobody has that name."}</p>}
      <ul ref={list} aria-label="Portraits" className="grid min-h-0 flex-1 auto-rows-max grid-cols-2 gap-3 overflow-y-auto p-1 max-xl:flex max-xl:snap-x max-xl:overflow-x-auto max-xl:pb-3">
        {shown.map((woman) => {
          const on = woman.id === selected;
          return (
            <li key={woman.id} data-chosen={on || undefined} className={`relative overflow-hidden rounded-xl border bg-card transition duration-200 max-xl:w-40 max-xl:shrink-0 max-xl:snap-start ${on ? "border-cobalt ring-2 ring-cobalt" : "border-line hover:border-cobalt motion-safe:hover:-translate-y-0.5"}`}>
              <button type="button" aria-pressed={on} aria-label={`Select ${woman.name}`} className="group block w-full text-left" onClick={() => onSelect(woman)}>
                <span className="relative block aspect-[3/4] overflow-hidden">
                  <Portrait plain={isCreated(woman.id)} woman={woman} className="size-full transition duration-300 motion-safe:group-hover:scale-105" />
                  <span className="absolute inset-x-0 bottom-0 bg-linear-to-t from-black/75 to-transparent px-2.5 pt-8 pb-2 text-white">
                    <span className="line-clamp-2 font-display text-lg leading-tight font-semibold break-words">{woman.name}{woman.profile && ` ${flagsOf(woman.profile)}`}</span>
                    {linesOf(woman).map((line) => <span key={line} className="block text-xs leading-snug opacity-90">{line}</span>)}
                  </span>
                  {on && <span className="absolute top-2 left-2 rounded-full bg-cobalt px-2 py-0.5 text-xs font-semibold text-on-cobalt">Selected</span>}
                </span>
              </button>
              <FirstPicture woman={woman} making={making.has(woman.id)} blocked={blocked} onQuick={onQuick} className="absolute inset-x-3 top-11 min-h-0 py-1.5! text-xs" />
              <button type="button" aria-pressed={woman.favorite} aria-label={`Favorite: ${woman.name}`} className={`absolute top-1.5 right-1.5 flex size-9 items-center justify-center rounded-full bg-black/45 text-lg transition hover:bg-black/70 ${woman.favorite ? "text-[#ff8ba0]" : "text-white"}`} onClick={() => onFavorite(woman)}>{woman.favorite ? "♥" : "♡"}</button>
              <button type="button" aria-label={`Generate Image: ${woman.name}`} disabled={blocked || woman.problem !== null} className="flex h-10 w-full items-center justify-center bg-cobalt text-sm font-semibold text-on-cobalt transition hover:bg-cobalt-deep disabled:cursor-not-allowed disabled:bg-soft" onClick={() => onQuick(woman)}>
                Generate Image
              </button>
              <div className="flex divide-x divide-line">
                {tool(woman, "Gallery", "View gallery", onGallery)}
                {tool(woman, "Edit", "Edit profile", onEdit)}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
