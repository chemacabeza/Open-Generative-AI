/* eslint-disable @next/next/no-img-element -- pictures that come with the studio */
import { useState, type ReactNode } from "react";

export interface TileOption {
  key: string;
  label: string;
  picture: string | null;
  dot?: string;
}
export interface Tile {
  id: string;
  label: string;
  options: TileOption[];
  /** The chosen ones. Empty means automatic. */
  chosen: readonly string[];
  /** What automatic stands for now, or what it means. */
  automatic: string;
  /** Its picture, when it stands for one of the options. */
  stands?: string | null;
  many?: number;
  /** The user's own words instead of an option. */
  own?: { value: string; placeholder: string; onChange: (text: string) => void };
}

function Lock({ on, label, onToggle }: { on: boolean; label: string; onToggle: () => void }) {
  return (
    <button type="button" aria-pressed={on} aria-label={`Lock ${label}`} title={on ? "Locked: the random buttons leave it alone" : "Lock it, so that the random buttons leave it alone"} className={`flex size-9 shrink-0 items-center justify-center rounded-full transition ${on ? "bg-cobalt text-on-cobalt" : "text-soft hover:bg-wash hover:text-cobalt"}`} onClick={onToggle}>
      <svg viewBox="0 0 20 20" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><rect x="4" y="9" width="12" height="8" rx="2" fill={on ? "currentColor" : "none"} /><path d={on ? "M6.5 9V6.5a3.5 3.5 0 0 1 7 0V9" : "M6.5 9V6.5a3.5 3.5 0 0 1 6.8-1.2"} /></svg>
    </button>
  );
}
export { Lock };

const Picture = ({ src, className = "" }: { src: string | null; className?: string }) =>
  src ? <img src={src} alt="" loading="lazy" decoding="async" className={`bg-mat object-cover object-top ${className}`} /> : <span aria-hidden className={`motif block bg-wash opacity-70 ${className}`} />;

/** Every characteristic as a small card with its picture. The open one shows all of its options below, as large cards. */
export function Tiles({ name, tiles, locks, onLock, onChoose, children }: { name: string; tiles: readonly Tile[]; locks: readonly string[]; onLock: (id: string) => void; onChoose: (id: string, keys: string[]) => void; children?: ReactNode }) {
  const [open, setOpen] = useState(tiles[0]?.id ?? "");
  const shown = tiles.find(({ id }) => id === open) ?? tiles[0];
  const saying = ({ options, chosen, automatic, own }: Tile) => (chosen.length > 0 ? chosen.map((key) => options.find((each) => each.key === key)?.label).join(", ") : own?.value || automatic);
  return (
    <div className="min-w-0">
      <ul aria-label={name} className="flex snap-x gap-2 overflow-x-auto p-1 pb-3 sm:grid sm:grid-cols-3 sm:overflow-visible xl:max-2xl:grid-cols-2 min-[90rem]:max-2xl:grid-cols-3 2xl:grid-cols-4">
        {tiles.map((tile) => {
          const { id, label, options, chosen, stands } = tile;
          const now = options.find(({ key }) => key === (chosen[0] ?? stands));
          const on = shown.id === id;
          return (
            <li key={id} className={`flex w-52 shrink-0 snap-start items-center rounded-xl border pr-1 transition sm:w-auto ${on ? "border-cobalt bg-wash ring-1 ring-cobalt" : "border-line hover:border-cobalt"}`}>
              <button type="button" aria-expanded={on} aria-label={`${label}: ${saying(tile)}`} className="flex min-w-0 flex-1 items-center gap-2.5 p-1.5 text-left" onClick={() => setOpen(id)}>
                <Picture src={now?.picture ?? null} className={`size-12 shrink-0 rounded-lg ${chosen.length === 0 && now ? "opacity-60" : ""}`} />
                <span className="min-w-0 flex-1 leading-tight">
                  <span className="block text-sm leading-tight font-semibold">{label}</span>
                  <span className="block truncate text-xs text-soft">{saying(tile).replace(/^Automatic: (.+)$/, "$1 (auto)")}</span>
                </span>
              </button>
              <Lock on={locks.includes(id)} label={label} onToggle={() => onLock(id)} />
            </li>
          );
        })}
      </ul>
      <fieldset className="mt-2 min-w-0">
        <legend className="font-semibold">{shown.label}{shown.many && <span className="font-normal text-soft"> · up to {shown.many}</span>}</legend>
        <div className="mt-2 grid grid-cols-3 gap-2.5 p-1 sm:grid-cols-4 lg:grid-cols-5 2xl:grid-cols-6">
          {[{ key: "auto", label: "Automatic", picture: null } as TileOption, ...shown.options].map(({ key, label, picture, dot }) => {
            const automatic = key === "auto";
            const on = automatic ? shown.chosen.length === 0 && !shown.own?.value : shown.chosen.includes(key);
            const full = !automatic && !on && shown.many !== undefined && shown.many > 1 && shown.chosen.length >= shown.many;
            return (
              <button
                key={key} type="button" aria-pressed={on} disabled={full} aria-label={`${shown.label}: ${label}`}
                className={`group relative overflow-hidden rounded-xl border bg-card text-left transition duration-200 disabled:opacity-45 ${on ? "border-cobalt ring-2 ring-cobalt" : "border-line hover:border-cobalt motion-safe:enabled:hover:-translate-y-0.5"}`}
                onClick={() => onChoose(shown.id, automatic ? [] : (shown.many ?? 1) > 1 ? (on ? shown.chosen.filter((each) => each !== key) : [...shown.chosen, key]) : [key])}
              >
                <span className="relative block aspect-[4/5] overflow-hidden">
                  <Picture src={automatic ? (shown.options.find((each) => each.key === shown.stands)?.picture ?? null) : picture} className={`size-full transition duration-300 motion-safe:group-hover:scale-105 ${automatic && shown.stands ? "opacity-50" : ""}`} />
                  {automatic && <span className="absolute inset-0 flex items-center justify-center"><span className="rounded-full bg-card/90 px-2.5 py-1 text-xs font-semibold text-cobalt">Auto</span></span>}
                  {on && <span aria-hidden className="absolute top-1.5 right-1.5 flex size-6 items-center justify-center rounded-full bg-cobalt text-sm text-on-cobalt">✓</span>}
                </span>
                <span className="flex min-h-10 items-center gap-1.5 px-2 py-1 text-xs leading-tight font-medium sm:text-sm">
                  {dot && <span aria-hidden className="size-3.5 shrink-0 rounded-full border border-edge" style={{ background: dot }} />}
                  <span className="min-w-0">{label}{automatic && shown.automatic !== "Automatic" && <span className="block text-xs font-normal text-soft">{shown.automatic.replace(/^Automatic: /, "")}</span>}</span>
                </span>
              </button>
            );
          })}
        </div>
        {shown.own && <label className="mt-3 block text-sm font-semibold">Or in your own words<input key={shown.id} maxLength={200} className="mt-1 min-h-11 w-full rounded-xl border border-edge bg-card px-3 font-normal placeholder:text-soft" placeholder={shown.own.placeholder} value={shown.own.value} onChange={({ target }) => shown.own!.onChange(target.value)} /></label>}
      </fieldset>
      {children}
    </div>
  );
}
