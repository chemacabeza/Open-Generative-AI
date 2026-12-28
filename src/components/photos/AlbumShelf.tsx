import { useRef, useState } from "react";
import { FAMILY_LABEL } from "@/lib/models";
import { personOf, photoUrl, type PhotoAlbum } from "@/lib/photos";
import type { Shown } from "../library/describe";
import { plural } from "../library/shared";
import { AlbumCard } from "./AlbumCard";
import { AlbumCover, LinkLora, RenameAlbum } from "./dialogs";
import { PhotoViewer } from "./PhotoViewer";
import { usePhotos } from "./usePhotos";

interface Props {
  loras: readonly Shown[];
  /** The columns, as classes. */
  grid: string;
  query: string;
  selected: readonly string[];
  /** Why a LoRA can't be selected now. */
  blocked: (lora: Shown) => string | null;
  onSelect: (lora: Shown) => void;
  /** Opens the album's own page, where photographs are reviewed and become datasets. */
  onPage: (album: string) => void;
  onReference: (url: string) => void;
}

/** The user's Google Photos albums, wherever a character is chosen. */
export function AlbumShelf({ loras, grid, query, selected, blocked, onSelect, onPage, onReference }: Props) {
  const { state, problem, act, importFiles, sending } = usePhotos();
  const [open, setOpen] = useState<{ what: "lora" | "cover" | "name" | "view"; album: string } | null>(null);
  const files = useRef<HTMLInputElement>(null);
  const target = useRef<string | null>(null);
  if (!state) return <p role="status" className="text-soft">{problem ?? "Reading your albums."}</p>;

  const text = query.trim().toLowerCase();
  const linked = (album: PhotoAlbum) => loras.find(({ sha256 }) => sha256 === album.lora) ?? null;
  const shown = state.albums.filter((album) => [album.name, album.description, linked(album)?.person].some((each) => each?.toLowerCase().includes(text))).sort((a, b) => personOf(a.name).localeCompare(personOf(b.name)));
  const album = open && state.albums.find(({ id }) => id === open.album);
  const choose = (id: string) => {
    target.current = id;
    files.current?.click();
  };
  const card = (each: PhotoAlbum) => {
    const lora = linked(each);
    // Any version of the same person counts.
    const inUse = lora !== null && loras.some((other) => selected.includes(other.sha256) && (other === lora || (lora.model !== null && other.model?.id === lora.model.id)));
    const why = lora && !inUse ? blocked(lora) : null;
    return (
      <AlbumCard
        key={each.id} album={each} selected={inUse} lora={lora?.person ?? lora?.name ?? null} model={lora && (lora.baseModel ?? FAMILY_LABEL[lora.family])}
        primary={lora && <button type="button" aria-pressed={inUse} className={`btn rounded-xl ${inUse ? "border-cobalt text-cobalt" : "btn-main"}`} disabled={why !== null} title={why ?? undefined} aria-label={`${inUse ? "Remove Character" : "Select Character"} ${personOf(each.name)}`} onClick={() => onSelect(lora)}>{inUse ? "Remove Character" : "Select Character"}</button>}
        onGallery={() => (each.images.length > 0 ? setOpen({ what: "view", album: each.id }) : onPage(each.id))}
        onFavorite={() => void act("update", { album: each.id, favorite: !each.favorite })}
        onImport={() => choose(each.id)}
        onCover={() => setOpen({ what: "cover", album: each.id })}
        onRename={() => setOpen({ what: "name", album: each.id })}
        onLora={() => setOpen({ what: "lora", album: each.id })}
      />
    );
  };
  const groups = [["Ready to select", shown.filter((each) => linked(each))], ["Albums without a LoRA", shown.filter((each) => !linked(each))]] as const;
  const close = () => setOpen(null);

  return (
    <>
      <input ref={files} type="file" aria-label="Photographs or ZIP files to import" className="sr-only" tabIndex={-1} accept="image/png,image/jpeg,image/webp,.zip,application/zip" multiple onChange={({ target: field }) => {
        void importFiles([...(field.files ?? [])], target.current);
        field.value = "";
      }} />
      <p role="status" className="text-sm text-soft">
        {sending ? `Importing ${sending.name}.` : `${plural(state.albums.length, "album")}, ${plural(state.images.length, "photograph")} imported. Google shows apps only one cover per shared album: open an album, choose “Download all”, and import the ZIP file.`}
      </p>
      {[state.problem, problem].filter(Boolean).map((each) => <p key={each} role="alert" className="mt-3 rounded-tile border border-clay bg-clay-wash px-4 py-3">{each}</p>)}
      {state.result && <p role="status" className="mt-2 rounded-tile bg-wash px-3 py-2 text-sm">{plural(state.result.added, "new photograph")}. {state.result.duplicates > 0 && `${plural(state.result.duplicates, "was", "were")} here already and stored once.`} {state.result.skipped.length > 0 && `${state.result.skipped.length} left out.`}</p>}
      {state.albums.length === 0 && <p className="mt-3">No albums yet. Add your links under Google Photos.</p>}
      {state.albums.length > 0 && shown.length === 0 && <p className="mt-3">No album matches.</p>}
      {groups.map(([title, all]) => all.length > 0 && (
        <section key={title} aria-label={title} className="mt-4">
          <h3 className="font-display text-lg font-semibold">{title} ({all.length})</h3>
          <ul aria-label={title} className={`mt-1 -mx-2 grid ${grid}`}>{all.map(card)}</ul>
        </section>
      ))}

      {open?.what === "lora" && album && <LinkLora album={album} loras={loras} act={act} onClose={close} />}
      {open?.what === "name" && album && <RenameAlbum album={album} act={act} onClose={close} />}
      {open?.what === "cover" && album && <AlbumCover album={album} images={state.images} act={act} onImport={() => choose(album.id)} onClose={close} />}
      {open?.what === "view" && album && album.images.length > 0 && (
        <PhotoViewer images={album.images.flatMap((sha256) => state.images.find((each) => each.sha256 === sha256) ?? [])} start={album.images[0]} onClose={close} actions={(image, leave) => (
          <>
            <button type="button" className="btn btn-main" onClick={() => void act("update", { album: album.id, cover: image.sha256 })}>Set as album cover</button>
            {album.lora && <button type="button" className="btn" onClick={() => void act("lora-cover", { lora: album.lora, image: image.sha256 })}>Set as character cover</button>}
            <button type="button" className="btn" aria-pressed={image.favorite} onClick={() => void act("favorite", { images: [image.sha256], on: !image.favorite })}>{image.favorite ? "Remove from favorites" : "Add to favorites"}</button>
            <button type="button" className="btn" onClick={() => (leave(), onReference(photoUrl(image.sha256)))}>Use as reference image</button>
            <button type="button" className="btn" onClick={() => (leave(), onPage(album.id))}>Select several, or prepare a dataset</button>
            <a className="btn" href={album.url} target="_blank" rel="noreferrer">Open Google Photos album</a>
          </>
        )} />
      )}
    </>
  );
}
