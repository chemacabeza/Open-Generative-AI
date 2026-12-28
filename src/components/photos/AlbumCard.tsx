/* eslint-disable @next/next/no-img-element -- the user's own files */
import type { ReactNode } from "react";
import { ALBUM_STATUS, LINK_STATE, personOf, type PhotoAlbum } from "@/lib/photos";
import { plural } from "../library/shared";

const LINK = "min-h-8 font-medium text-cobalt underline underline-offset-4";
const TONE = { training: "bg-clay-wash text-clay", trained: "bg-wash text-cobalt-deep", ready: "bg-wash text-cobalt-deep", dataset: "bg-wash text-cobalt-deep", import: "bg-paper text-soft", association: "bg-paper text-soft" } as const;

export function Heart({ on, label, onClick }: { on: boolean; label: string; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={on} aria-label={label} className={`flex size-9 items-center justify-center rounded-full bg-card/90 shadow ${on ? "text-clay" : "text-soft hover:text-clay"}`} onClick={onClick}>
      <svg aria-hidden viewBox="0 0 24 24" className="size-5" fill={on ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"><path d="M12 20 4.5 12.5A5.3 5.3 0 0 1 12 5a5.3 5.3 0 0 1 7.5 7.5Z" /></svg>
    </button>
  );
}

export interface AlbumActions {
  onGallery: () => void;
  onFavorite: () => void;
  onImport: () => void;
  onCover: () => void;
  onRename: () => void;
  onLora: () => void;
  onRemove?: () => void;
}

/** One album of the user, always recognizable as an album: it becomes usable for images through a LoRA. */
export function AlbumCard({ album, lora, model, list = false, selected = false, primary, onGallery, onFavorite, onImport, onCover, onRename, onLora, onRemove }: AlbumActions & { album: PhotoAlbum; /** The character it belongs to. */ lora: string | null; /** What that works with. */ model?: string | null; list?: boolean; selected?: boolean; primary?: ReactNode }) {
  const { name, url, cover, description, images, state, status, favorite } = album;
  const person = personOf(name);
  const picture = cover ? <img src={cover} alt="" loading="lazy" decoding="async" className={`${list ? "h-32 w-24" : "aspect-[3/4] w-full"} bg-wash object-cover object-[50%_20%] transition duration-300 motion-safe:group-hover:scale-[1.03]`} /> : <span aria-hidden className={`motif block bg-wash ${list ? "h-32 w-24" : "aspect-[3/4] w-full"}`} />;
  return (
    <li aria-label={name} className={`${list ? "" : "p-2 [contain-intrinsic-size:auto_38rem]"} [content-visibility:auto]`}>
      <div className={`group relative flex h-full overflow-hidden rounded-2xl border bg-card shadow-sm transition duration-200 hover:shadow-lg ${list ? "flex-wrap gap-4 p-3" : "flex-col"} ${selected ? "border-cobalt ring-2 ring-cobalt" : "border-line"}`}>
        <button type="button" aria-label={`View Gallery of ${name} by its cover`} className={`relative block shrink-0 overflow-hidden outline-offset-[-3px]! ${list ? "rounded-xl" : ""}`} onClick={onGallery}>
          {picture}
          {!list && <span className="absolute inset-x-2 bottom-2 flex flex-wrap justify-end gap-1 text-xs font-medium text-white *:rounded-full *:bg-shade/75 *:px-2 *:py-0.5"><span>Google Photos</span>{images.length > 0 && <span>{plural(images.length, "photo")}</span>}</span>}
        </button>
        <span className="absolute top-2 right-2"><Heart on={favorite} label={`Favorite ${name}`} onClick={onFavorite} /></span>
        <div className={`flex min-w-0 flex-1 flex-col gap-1 ${list ? "basis-64 pr-10" : "p-3"}`}>
          <p className="font-display text-xl leading-tight font-semibold break-words">{person}</p>
          {person !== name && <p className="text-sm break-words text-soft">{name}</p>}
          <p><span className={`inline-block rounded-full px-2.5 py-0.5 text-sm font-medium ${TONE[status]}`}>{ALBUM_STATUS[status]}</span></p>
          {description && <p className="line-clamp-2 text-sm break-words text-soft">{description}</p>}
          <p className="text-sm">{images.length > 0 ? `${plural(images.length, "photograph")} imported` : "No photographs imported yet"}</p>
          <p className="text-sm break-words">{lora ? <>LoRA of <strong>{lora}</strong>{model && `, for ${model}`}</> : <span className="text-soft">No LoRA linked</span>}</p>
          {state !== "open" && <p className="text-sm text-clay">{LINK_STATE[state]}</p>}
          <div className="mt-auto grid grid-cols-1 gap-2 pt-2">
            {primary}
            <div className="flex flex-wrap gap-2 *:flex-auto">
              <a href={url} target="_blank" rel="noreferrer" className="btn px-2" aria-label={`Open Album ${name} in Google Photos`}>Open Album</a>
              <button type="button" className="btn px-2" aria-label={`View Gallery of ${name}`} onClick={onGallery}>View Gallery</button>
              <button type="button" className="btn px-2" aria-label={`Import Photos into ${name}`} onClick={onImport}>Import Photos</button>
            </div>
            <div className="flex flex-wrap gap-x-4 text-sm">
              <button type="button" className={LINK} aria-label={`Change Cover of ${name}`} onClick={onCover}>Change Cover</button>
              <button type="button" className={LINK} aria-label={`Rename Album ${name}`} onClick={onRename}>Rename Album</button>
              <button type="button" className={LINK} aria-label={`${lora ? "Change" : "Associate"} LoRA of ${name}`} onClick={onLora}>{lora ? "Change LoRA" : "Associate LoRA"}</button>
              {onRemove && <button type="button" className="min-h-8 font-medium text-clay underline underline-offset-4" aria-label={`Remove ${name} from library`} onClick={onRemove}>Remove</button>}
            </div>
          </div>
        </div>
      </div>
    </li>
  );
}
