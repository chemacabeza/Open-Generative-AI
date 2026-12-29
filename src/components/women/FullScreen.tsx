/* eslint-disable @next/next/no-img-element -- the user's own pictures */
import { useEffect, useState, type KeyboardEvent } from "react";

export interface FullPicture {
  id: string;
  src: string;
  alt: string;
  download?: string;
}

/** Pictures over the whole screen, one after the other. */
export function FullScreen({ title, pictures, start, onShow, onClose }: { title: string; pictures: readonly FullPicture[]; start: string; onShow?: (id: string) => void; onClose: () => void }) {
  const [dialog, setDialog] = useState<HTMLDialogElement | null>(null);
  const [shown, setShown] = useState(start);
  useEffect(() => {
    dialog?.showModal();
    void dialog?.requestFullscreen?.().catch(() => undefined); // it still covers the whole window
  }, [dialog]);
  const at = Math.max(0, pictures.findIndex(({ id }) => id === shown));
  const picture = pictures[at];
  const go = (step: number) => {
    const next = pictures[(at + step + pictures.length) % pictures.length];
    setShown(next.id);
    onShow?.(next.id);
  };
  const press = (event: KeyboardEvent) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    go(event.key === "ArrowLeft" ? -1 : 1);
  };
  if (!picture) return null;
  const round = "absolute flex items-center justify-center rounded-full bg-white/15 text-white transition hover:bg-white/30";
  return (
    <dialog ref={setDialog} aria-label={`${title}, full screen`} onKeyDown={press} onClose={onClose} className="m-0 h-screen max-h-none w-screen max-w-none bg-black text-white backdrop:bg-black">
      <img key={picture.id} src={picture.src} alt={picture.alt} className="size-full object-contain" />
      <p className="absolute top-5 left-5 rounded-full bg-black/50 px-3 py-1 text-sm" aria-live="polite">{at + 1} of {pictures.length}</p>
      {picture.download && <a href={picture.download} download className={`${round} top-4 right-20 h-12 px-4 text-sm`}>Download</a>}
      <button type="button" autoFocus aria-label="Close" className={`${round} top-4 right-4 size-12 text-2xl`} onClick={() => dialog?.close()}>×</button>
      {pictures.length > 1 && (
        <>
          <button type="button" aria-label="Previous" className={`${round} top-1/2 left-4 size-14 -translate-y-1/2 text-3xl`} onClick={() => go(-1)}>‹</button>
          <button type="button" aria-label="Next" className={`${round} top-1/2 right-4 size-14 -translate-y-1/2 text-3xl`} onClick={() => go(1)}>›</button>
        </>
      )}
    </dialog>
  );
}
