/* eslint-disable @next/next/no-img-element -- local pictures need no optimizing */
import { createContext, useContext, useState } from "react";
import { coverUrl, smallUrl, type PreviewState } from "@/lib/previews";

/** What is known about pictures of LoRAs, for every place that shows one. */
export const Pictures = createContext<PreviewState | null>(null);

const TILES = ["bg-wash bg-size-[48px_48px]", "bg-paper bg-size-[32px_32px]", "bg-clay-wash bg-size-[64px_64px]", "bg-card bg-size-[24px_24px]"];

/** The LoRA's cover, or a tile that is always the same for the same LoRA. */
export function LoraPicture({ lora, className, note = false }: { lora: { sha256: string; preview: boolean }; className: string; /** Says so where there is no picture. */ note?: boolean }) {
  const cover = coverUrl(lora, useContext(Pictures));
  const source = cover && smallUrl(cover);
  const [loaded, setLoaded] = useState<string | null>(null);
  const [broken, setBroken] = useState<string | null>(null);
  const tile = `motif ${TILES[parseInt(lora.sha256.slice(0, 2), 16) % TILES.length]} ${className}`;
  if (!source || broken === source) {
    return note ? <div data-tile className={`${tile} flex items-center justify-center`}><p className="rounded-tile bg-card px-3 py-1.5 text-center text-sm font-medium text-ink">No preview available</p></div> : <div aria-hidden data-tile className={tile} />;
  }
  return (
    <img
      key={source}
      ref={(image) => {
        if (image?.complete && image.naturalWidth > 0) setLoaded(source); // it came from the browser's cache before React listened
      }}
      src={source}
      alt=""
      loading="lazy"
      decoding="async"
      className={`${className} bg-wash object-cover object-top ${loaded === source ? "" : "motion-safe:animate-pulse"}`}
      onLoad={() => setLoaded(source)}
      onError={() => setBroken(source)}
    />
  );
}
