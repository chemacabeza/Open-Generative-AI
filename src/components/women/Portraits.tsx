/* eslint-disable @next/next/no-img-element -- local pictures need no optimizing */
import { useState, type ReactNode } from "react";
import type { Woman } from "@/lib/women";
import { FIELD } from "../library/shared";

const plain = (text: string) => text.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "");

const ICONS = {
  gallery: "M4 5h16v14H4zM4 15l4.5-4.5 4 4 3-3L20 16M15.5 9h.01",
  quick: "M13 3L5 14h6l-1 7 8-11h-6z",
  edit: "M4 20h4L19 9l-4-4L4 16zM13 7l4 4",
};
const Icon = ({ path }: { path: string }) => (
  <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={path} />
  </svg>
);

/** Her cover, or her initial while there is none. */
export function Portrait({ woman, className = "" }: { woman: Pick<Woman, "name" | "cover">; className?: string }) {
  const [broken, setBroken] = useState<string | null>(null);
  if (!woman.cover || broken === woman.cover) return <span aria-hidden className={`flex items-center justify-center bg-wash font-display text-5xl text-cobalt ${className}`}>{woman.name.slice(0, 1)}</span>;
  return <img src={woman.cover} alt="" loading="lazy" decoding="async" className={`bg-wash object-cover object-top ${className}`} onError={() => setBroken(woman.cover)} />;
}

interface Props {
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

export function Portraits({ women, selected, blocked, onSelect, onFavorite, onGallery, onQuick, onEdit, onAdd, notice }: Props) {
  const [query, setQuery] = useState("");
  const [favorites, setFavorites] = useState(false);
  const wanted = plain(query.trim());
  const shown = women.filter((woman) => (!favorites || woman.favorite) && plain(woman.name).includes(wanted));
  const tool = (woman: Woman, short: string, label: string, path: string, run: (woman: Woman) => void) => (
    <button type="button" title={label} aria-label={`${label}: ${woman.name}`} className="flex h-9 flex-1 items-center justify-center gap-1 text-xs font-medium text-soft transition hover:bg-wash hover:text-cobalt" onClick={() => run(woman)}>
      <Icon path={path} />{short}
    </button>
  );
  return (
    <section aria-label="Women" className="flex min-h-0 min-w-0 flex-col gap-3 rounded-2xl border border-line bg-card p-3">
      <button type="button" className="btn btn-main min-h-11 rounded-xl" onClick={onAdd}>+ Add Another Woman</button>
      {notice}
      <div className="flex gap-2">
        <input type="search" aria-label="Search by name" placeholder="Search by name" className={`${FIELD} rounded-xl`} value={query} onChange={({ target }) => setQuery(target.value)} />
        <button type="button" aria-pressed={favorites} aria-label="Only favorites" title="Only favorites" className={`btn shrink-0 rounded-xl text-lg ${favorites ? "border-cobalt bg-wash text-cobalt-deep" : ""}`} onClick={() => setFavorites(!favorites)}>{favorites ? "♥" : "♡"}</button>
      </div>
      <p role="status" className="text-sm text-soft">{shown.length === women.length ? `${women.length} ${women.length === 1 ? "woman" : "women"}` : `${shown.length} of ${women.length} women`}</p>
      {shown.length === 0 && <p className="rounded-xl bg-wash p-4 text-sm leading-relaxed">{women.length === 0 ? "Nobody is here yet. Add a woman from one of your LoRAs." : favorites && !wanted ? "You have no favorites yet. Tap the heart on a portrait." : "Nobody has that name."}</p>}
      <ul aria-label="Portraits" className="grid min-h-0 flex-1 auto-rows-max grid-cols-2 gap-3 overflow-y-auto p-1 max-xl:flex max-xl:snap-x max-xl:overflow-x-auto max-xl:pb-3">
        {shown.map((woman) => {
          const on = woman.id === selected;
          return (
            <li key={woman.id} className={`relative overflow-hidden rounded-xl border bg-card transition duration-200 max-xl:w-40 max-xl:shrink-0 max-xl:snap-start ${on ? "border-cobalt ring-2 ring-cobalt" : "border-line hover:border-cobalt motion-safe:hover:-translate-y-0.5"}`}>
              <button type="button" aria-pressed={on} aria-label={`Select ${woman.name}`} className="group block w-full text-left" onClick={() => onSelect(woman)}>
                <span className="relative block aspect-[3/4] overflow-hidden">
                  <Portrait woman={woman} className="size-full transition duration-300 motion-safe:group-hover:scale-105" />
                  <span className="absolute inset-x-0 bottom-0 bg-linear-to-t from-black/75 to-transparent px-2.5 pt-8 pb-2 text-white">
                    <span className="block truncate font-display text-lg leading-tight font-semibold">{woman.name}</span>
                    {woman.about && <span className="block truncate text-xs opacity-90">{woman.about}</span>}
                  </span>
                  {on && <span className="absolute top-2 left-2 rounded-full bg-cobalt px-2 py-0.5 text-xs font-semibold text-on-cobalt">Selected</span>}
                </span>
              </button>
              <button type="button" aria-pressed={woman.favorite} aria-label={`Favorite: ${woman.name}`} className={`absolute top-1.5 right-1.5 flex size-9 items-center justify-center rounded-full bg-black/45 text-lg transition hover:bg-black/70 ${woman.favorite ? "text-[#ff8ba0]" : "text-white"}`} onClick={() => onFavorite(woman)}>{woman.favorite ? "♥" : "♡"}</button>
              <button type="button" aria-label={`Generate Image: ${woman.name}`} disabled={blocked || woman.problem !== null} className="flex h-10 w-full items-center justify-center gap-1.5 bg-cobalt text-sm font-semibold text-on-cobalt transition hover:bg-cobalt-deep disabled:cursor-not-allowed disabled:bg-soft" onClick={() => onQuick(woman)}>
                <Icon path={ICONS.quick} />Generate Image
              </button>
              <div className="flex divide-x divide-line">
                {tool(woman, "Gallery", "View gallery", ICONS.gallery, onGallery)}
                {tool(woman, "Edit", "Edit profile", ICONS.edit, onEdit)}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
