import { FAMILY_LABEL, LORA_LIMITS } from "@/lib/models";
import { LoraPicture, Pictures } from "../LoraPicture";
import { useContext, type ReactNode } from "react";
import { openInMixer } from "../useRoute";
import { KIN, parentOf, type Shown } from "./describe";
import { fileSize, PageLink, plural } from "./shared";

interface Props {
  lora: Shown;
  grid: boolean;
  /** Small cards leave out what isn't needed to recognize someone. */
  compact: boolean;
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
  /** Asks whom it shows. */
  onPerson: () => void;
  onRestore: () => void;
  /** Set when this card stands for several files of one character. */
  versions?: { count: number; choice: ReactNode };
}

export function LoraCard({ lora, grid, compact, used, full, fits, blocked, switchTo, favorite, strength, busy, onStrength, onToggle, onUse, onFavorite, onGallery, onPerson, onRestore, versions }: Props) {
  const { name, label, published, kind, family, size, path, copies, allWords, model, baseModel, version, person, kin } = lora;
  const [low, high] = LORA_LIMITS.strength;
  const misfit = fits?.works === false;
  const known = useContext(Pictures);
  const shelf = known?.shelf?.[lora.sha256];
  const onCivitai = model !== null && model.images > 0;
  const photos = onCivitai ? model.unique : (shelf?.photos ?? 0);
  const gallery = onCivitai || photos > 0;
  const shape = (
      <svg aria-hidden viewBox="0 0 24 24" className="size-5" fill={favorite ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
        {/* A square on its corner, with half a circle on each upper side. */}
        <path d="M12 20 4.5 12.5A5.3 5.3 0 0 1 12 5a5.3 5.3 0 0 1 7.5 7.5Z" />
      </svg>
  );
  const heart = <button type="button" className={`btn ${favorite ? "text-clay" : "text-soft"}`} aria-pressed={favorite} aria-label={`Favorite ${label}`} onClick={() => onFavorite(!favorite)}>{shape}</button>;
  const use = <button type="button" className="btn btn-main px-2" disabled={busy || blocked !== null} title={blocked ?? undefined} aria-label={`Use LoRA ${label}`} onClick={onUse}>Use LoRA</button>;
  const add = (
    <button type="button" className={`btn px-2 disabled:cursor-not-allowed disabled:opacity-50 ${used ? "" : "border-cobalt text-cobalt"}`} disabled={!used && (full || misfit)} aria-label={`${used ? "Remove" : "Add"} LoRA ${label}`} title={used ? "Take it out of the mix" : "Add it to the mix"} onClick={onToggle}>
      {used ? "Remove from Mix" : "Add to Mix"}
    </button>
  );
  const slider = (
    <label className="flex items-center gap-2 text-sm">
      <span className={compact ? "sr-only" : "text-soft"}>Strength</span>
      <input type="range" className="min-w-0 flex-1 accent-cobalt" aria-label={`${label} strength`} min={low} max={high} step={LORA_LIMITS.step} value={strength} onChange={({ target }) => onStrength(Number(target.value))} />
      <output className="w-9 text-right tabular-nums">{strength.toFixed(2)}</output>
    </label>
  );
  const mixer = (
    <button type="button" className="min-h-8 text-sm font-medium text-cobalt underline underline-offset-4" aria-label={`Open ${label} in LoRA Mixer`} onClick={(event) => (event.currentTarget.closest("dialog")?.close(), openInMixer({ loras: [{ sha256: lora.sha256, strength }] }))}>Open in LoRA Mixer</button>
  );
  const album = known?.albums?.[lora.sha256];
  const own = known?.covers[lora.sha256] !== undefined;
  const links = (model || album) && (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
      {model && <PageLink href={model.url}>Civitai page</PageLink>}
      {album && <a href={`#/photos/${album}`} className="font-medium text-cobalt underline underline-offset-4" onClick={(event) => event.currentTarget.closest("dialog")?.close()}>Google Photos album</a>}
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
  const said = [person, version].filter(Boolean).join(" ").toLowerCase();
  const alias = published !== null && published !== name && published.toLowerCase() !== said && <p className="text-sm break-words text-soft">{published}</p>;

  const from = kin && (
    <p className="text-sm text-soft">
      {KIN[kin]}.{" "}
      {kin !== "training" && <button type="button" className="min-h-8 font-medium text-cobalt underline underline-offset-4" aria-label={`Change whom ${label} shows`} onClick={onPerson}>Change…</button>}
    </p>
  );
  const change = (
    <button type="button" className="btn px-2" aria-label={`${gallery || own ? "Change" : "Choose"} cover of ${label}`} title={gallery ? "Pick another picture in the gallery, or one from this computer" : "Say whom it shows, or use a picture from this computer"} onClick={gallery ? onGallery : onPerson}>
      {gallery || own ? "Change Cover" : "Choose Cover"}
    </button>
  );
  const restore = (own || model?.changed) && <button type="button" className="min-h-8 text-sm font-medium text-cobalt underline underline-offset-4" aria-label={`Restore original cover of ${label}`} onClick={onRestore}>Restore original cover</button>;

  if (grid) {
    const picture = <LoraPicture lora={lora} note className="aspect-[3/4] w-full transition duration-300 motion-safe:group-hover:scale-[1.04]" />;
    return (
      // Cards out of sight aren't drawn, so that a large library stays fast.
      <li title={path} className="flex [contain-intrinsic-size:auto_38rem] [content-visibility:auto]">
        <div className={`group relative flex w-full flex-col overflow-hidden rounded-xl border bg-card shadow-sm transition duration-200 hover:shadow-lg ${used ? "border-cobalt ring-2 ring-cobalt ring-inset" : "border-line"}`}>
          <div className="p-1.5 pb-0">
              <button type="button" className="relative block w-full overflow-hidden rounded-lg" aria-label={`${used ? "Remove" : "Add"} ${label} by its photograph`} aria-pressed={used} disabled={!used && (full || misfit)} onClick={onToggle}>
                {picture}
                {gallery && <span aria-hidden className="absolute right-2 bottom-2 rounded-full bg-shade/75 px-2.5 py-0.5 text-sm text-white">{plural(photos, "photo")}</span>}
              </button>
          </div>
          {used && <span aria-hidden className="absolute top-3.5 left-3.5 rounded-full bg-cobalt px-3 py-1 text-sm font-semibold text-on-cobalt shadow">In the mix</span>}
          <button type="button" className={`absolute top-3.5 right-3.5 flex size-10 items-center justify-center rounded-full bg-card/90 shadow ${favorite ? "text-clay" : "text-soft hover:text-clay"}`} aria-pressed={favorite} aria-label={`Favorite ${label}`} onClick={() => onFavorite(!favorite)}>{shape}</button>
          <div className="flex min-w-0 flex-1 flex-col gap-1 p-3">
            <p className="font-display text-lg leading-tight font-semibold break-words">{person ?? name}</p>
            {versions && <p className="text-sm text-soft">{versions.count} LoRA versions</p>}
            {!versions && label !== name && <p className="text-sm break-all text-soft">In {parentOf(path)}</p>}
            <p className="text-sm text-soft">{[version && `Version ${version}`, baseModel ?? FAMILY_LABEL[family], fileSize(size)].filter(Boolean).join(" · ")}</p>
            {lora.advised !== null && <p className="text-sm text-soft">Recommended strength {lora.advised.toFixed(2)}</p>}
            {(!compact || misfit) && fit}
            <div className="mt-auto grid grid-cols-1 gap-2 pt-2">
              {slider}
              <div className="flex flex-wrap gap-2 *:flex-auto">
                {add}
                {use}
                {gallery && <button type="button" className="btn px-2" aria-label={`View gallery of ${label}`} onClick={onGallery}>View Gallery</button>}
                {change}
              </div>
              {!compact && mixer}
              <details className="text-sm">
                <summary className="flex min-h-8 w-fit cursor-pointer items-center font-medium text-soft">Advanced Settings</summary>
                <div className="grid grid-cols-1 gap-1.5 pt-1">
                  {versions?.choice}
                  <p className="break-all text-soft">File: {name}</p>
                  {alias}
                  {words}
                  {from}
                  {(links || restore) && <div className="flex flex-wrap items-center gap-x-4">{links}{restore}</div>}
                </div>
              </details>
            </div>
          </div>
        </div>
      </li>
    );
  }
  return (
    <li className="flex flex-wrap items-center gap-3 py-3">
      <LoraPicture lora={lora} className="h-28 w-21 shrink-0 rounded-lg" />
      <div className="min-w-0 flex-1 basis-56">
        <p className="font-medium break-words">{person ?? name}</p>
        {person && <p className="text-sm break-words text-soft">{name}</p>}
        {alias}
        <p className="text-sm break-all text-soft">
          {kind} for {baseModel ?? FAMILY_LABEL[family]}, {fileSize(size)}. {path}
          {copies.length > 0 && ` (and ${plural(copies.length, "identical copy", "identical copies")})`}
        </p>
        {lora.advised !== null && <p className="text-sm text-soft">Recommended strength {lora.advised.toFixed(2)}</p>}
        {words}
        {fit}
        {from}
        <div className="flex flex-wrap items-center gap-x-4">
          {gallery && <button type="button" className="min-h-8 text-sm font-medium text-cobalt underline underline-offset-4" aria-label={`View gallery of ${label}`} onClick={onGallery}>View gallery ({photos})</button>}
          {links}
          {restore}
          {mixer}
        </div>
      </div>
      <div className="grid gap-2">
        {versions?.choice}
        {slider}
        <div className="flex flex-wrap gap-2">{use}{add}{change}{heart}</div>
      </div>
    </li>
  );
}
