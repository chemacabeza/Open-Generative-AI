import { useEffect } from "react";
import { photoUrl, type PhotoAlbum, type PhotoImage } from "@/lib/photos";
import { wearPhoto } from "../useRoute";
import { PhotoViewer } from "./PhotoViewer";
import { usePhotos, type PhotoAct } from "./usePhotos";

interface ViewProps {
  album: PhotoAlbum;
  images: readonly PhotoImage[];
  act: PhotoAct;
  /** Opens the album's own page, where photographs are reviewed and become datasets. */
  onPage: (album: string) => void;
  onReference: (url: string) => void;
  /** Runs before Women Studio opens with the look of a photograph. */
  onLook: () => void;
  onClose: () => void;
}

/** Every photograph of an album that is on this computer. */
export function AlbumView({ album, images, act, onPage, onReference, onLook, onClose }: ViewProps) {
  return (
    <PhotoViewer images={album.images.flatMap((sha256) => images.find((each) => each.sha256 === sha256) ?? [])} start={album.images[0]} onClose={onClose} actions={(image, leave) => (
      <>
        {album.lora && <button type="button" className="btn btn-main" onClick={() => (leave(), onLook(), wearPhoto(image.sha256))}>Use This Look</button>}
        {album.lora && <button type="button" className="btn" onClick={() => void act("lora-cover", { lora: album.lora, image: image.sha256 })}>Set as character cover</button>}
        <button type="button" className="btn" onClick={() => void act("update", { album: album.id, cover: image.sha256 })}>Set as album cover</button>
        <button type="button" className="btn" aria-pressed={image.favorite} onClick={() => void act("favorite", { images: [image.sha256], on: !image.favorite })}>{image.favorite ? "Remove from favorites" : "Add to favorites"}</button>
        <button type="button" className="btn" onClick={() => (leave(), onReference(photoUrl(image.sha256)))}>Use as reference image</button>
        <button type="button" className="btn" onClick={() => (leave(), onPage(album.id))}>Import more, or select several</button>
        <a className="btn" href={album.url} target="_blank" rel="noreferrer">Open Google Photos album</a>
      </>
    )} />
  );
}

/** The same, opened from a character's card. */
export function AlbumGallery({ album: id, ...rest }: Omit<ViewProps, "album" | "images" | "act"> & { album: string }) {
  const { state, act } = usePhotos();
  const album = state?.albums.find((each) => each.id === id);
  const gone = state !== null && !album?.images.length;
  const { onClose } = rest;
  useEffect(() => {
    if (gone) onClose();
  }, [gone, onClose]);
  return state && album && !gone ? <AlbumView {...rest} album={album} images={state.images} act={act} /> : null;
}
