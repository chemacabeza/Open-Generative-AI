/* eslint-disable @next/next/no-img-element -- local pictures need no optimizing */
import { useState } from "react";
import { FAMILY_LABEL, LORA_LIMITS, type LocalLora } from "@/lib/models";
import { pictureUrl, type PreviewModel } from "@/lib/previews";
import { fileSize, PageLink, plural } from "./shared";

export const parentOf = (path: string) => path.split("/").at(-2) ?? "";

export interface Shown extends LocalLora {
  /** Its name on Civitai, if it was published there. */
  published: string | null;
  allWords: string[];
  /** Tells files with the same name apart. */
  label: string;
  /** The published model that this file belongs to, with its pictures. */
  model: PreviewModel | null;
  baseModel: string | null;
}

interface Props {
  lora: Shown;
  grid: boolean;
  used: boolean;
  full: boolean;
  /** The chosen checkpoint, and whether it works with this adapter. */
  fits: { name: string; works: boolean } | null;
  /** Why it can't be used, or the checkpoint that using it chooses. */
  blocked: string | null;
  switchTo: string | null;
  favorite: boolean;
  strength: number;
  busy: boolean;
  onStrength: (strength: number) => void;
  onToggle: () => void;
  onUse: () => void;
  onFavorite: (on: boolean) => void;
  onGallery: () => void;
}

export function LoraCard({ lora, grid, used, full, fits, blocked, switchTo, favorite, strength, busy, onStrength, onToggle, onUse, onFavorite, onGallery }: Props) {
  const { name, label, published, kind, family, size, path, copies, allWords, model, baseModel } = lora;
  const [low, high] = LORA_LIMITS.strength;
  const misfit = fits?.works === false;
  const gallery = model !== null && model.images > 0;
  const heart = (
    <button type="button" className={`btn ${favorite ? "text-clay" : "text-soft"}`} aria-pressed={favorite} aria-label={`Favorite ${label}`} onClick={() => onFavorite(!favorite)}>
      <svg aria-hidden viewBox="0 0 24 24" className="size-5" fill={favorite ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
        {/* A square on its corner, with half a circle on each upper side. */}
        <path d="M12 20 4.5 12.5A5.3 5.3 0 0 1 12 5a5.3 5.3 0 0 1 7.5 7.5Z" />
      </svg>
    </button>
  );
  const use = <button type="button" className="btn btn-main" disabled={busy || blocked !== null} title={blocked ?? undefined} aria-label={`Use LoRA ${label}`} onClick={onUse}>Use LoRA</button>;
  const add = (
    <button type="button" className="btn disabled:cursor-not-allowed disabled:opacity-50" disabled={!used && (full || misfit)} aria-label={`${used ? "Remove" : "Add"} LoRA ${label}`} title={used ? "Take it out of the mix" : "Add it to the mix"} onClick={onToggle}>
      {used ? "Remove" : "Add"}
    </button>
  );
  const slider = (
    <label className="flex items-center gap-2 text-sm">
      <span className="text-soft">Strength</span>
      <input type="range" className="min-w-0 flex-1 accent-cobalt" aria-label={`${label} strength`} min={low} max={high} step={LORA_LIMITS.step} value={strength} onChange={({ target }) => onStrength(Number(target.value))} />
      <output className="w-9 text-right tabular-nums">{strength.toFixed(2)}</output>
    </label>
  );
  const links = model && (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
      {gallery && <button type="button" className="min-h-8 font-medium text-cobalt underline underline-offset-4" aria-label={`View gallery of ${label}`} onClick={onGallery}>View gallery ({model.here})</button>}
      <PageLink href={model.url}>Civitai page</PageLink>
    </div>
  );
  const words = allWords.length > 0 && <p className="text-sm break-words text-soft">Trigger words: {allWords.slice(0, 6).join(", ")}</p>;
  const fit = (
    <>
      {misfit && <p className="text-sm font-medium break-words text-clay">It doesn’t work with {fits.name}.</p>}
      {fits?.works && <p className="text-sm text-cobalt-deep">Compatible with the chosen model</p>}
      {switchTo && <p className="text-sm break-words text-soft">“Use LoRA” chooses {switchTo}.</p>}
    </>
  );
  const alias = published !== null && published !== name && <p className="text-sm break-words text-soft">{published}</p>;

  if (grid) {
    return (
      <li title={path} className={`flex flex-col overflow-hidden rounded-tile border bg-card ${used ? "border-cobalt ring-1 ring-cobalt" : "border-line"}`}>
        {gallery ? (
          <button type="button" className="group relative block overflow-hidden" aria-label={`Open the pictures of ${label}`} onClick={onGallery}>
            <Picture lora={lora} className="aspect-[4/5] w-full" />
            <span aria-hidden className="absolute right-2 bottom-2 rounded-tile bg-ink/75 px-2 py-0.5 text-sm text-white">{plural(model.here, "picture")}</span>
          </button>
        ) : (
          <Picture lora={lora} className="aspect-[4/5] w-full" />
        )}
        <div className="flex flex-1 flex-col gap-1 p-3">
          <p className="font-display text-lg leading-tight font-semibold break-words">{name}</p>
          {alias}
          {label !== name && <p className="text-sm break-all text-soft">In {parentOf(path)}</p>}
          <p className="text-sm text-soft">{baseModel ?? FAMILY_LABEL[family]}, {fileSize(size)}</p>
          {fit}
          {words}
          <div className="mt-auto grid gap-2 pt-2">
            {slider}
            {links}
            <div className="flex flex-wrap gap-2">
              <span className="flex flex-1 *:flex-1">{use}</span>
              {add}
              {heart}
            </div>
          </div>
        </div>
      </li>
    );
  }
  return (
    <li className="flex flex-wrap items-center gap-3 py-3">
      <Picture lora={lora} className="size-20 shrink-0 rounded-tile" />
      <div className="min-w-0 flex-1 basis-56">
        <p className="font-medium break-words">{name}</p>
        {alias}
        <p className="text-sm break-all text-soft">
          {kind} for {baseModel ?? FAMILY_LABEL[family]}, {fileSize(size)}. {path}
          {copies.length > 0 && ` (and ${plural(copies.length, "identical copy", "identical copies")})`}
        </p>
        {words}
        {fit}
        {links}
      </div>
      <div className="grid gap-2">
        {slider}
        <div className="flex gap-2">{use}{add}{heart}</div>
      </div>
    </li>
  );
}

const TILES = ["bg-wash bg-size-[48px_48px]", "bg-paper bg-size-[32px_32px]", "bg-clay-wash bg-size-[64px_64px]", "bg-card bg-size-[24px_24px]"];

/** The cover from Civitai, the picture next to the file, or a tile that is always the same for the same LoRA. */
function Picture({ lora: { sha256, preview, model }, className }: { lora: Shown; className: string }) {
  const source = model?.cover ? pictureUrl(model.id, model.cover) : preview ? `/api/local/loras/${sha256}/preview` : null;
  const [broken, setBroken] = useState<string | null>(null);
  if (source && broken !== source) return <img src={source} alt="" loading="lazy" decoding="async" className={`${className} bg-paper object-cover object-top`} onError={() => setBroken(source)} />;
  return <div aria-hidden data-tile className={`motif ${TILES[parseInt(sha256.slice(0, 2), 16) % TILES.length]} ${className}`} />;
}
