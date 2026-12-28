/* eslint-disable @next/next/no-img-element -- the user's own files */
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { photoUrl, thumbUrl, type PhotoImage } from "@/lib/photos";
import { Fact, Facts, fileSize } from "../library/shared";

const ZOOMS = [1, 1.5, 2, 3, 4];
const day = new Intl.DateTimeFormat("en", { dateStyle: "medium" });

/** One picture after the other, over everything else. */
export function PhotoViewer({ images, start, actions, onClose }: { images: PhotoImage[]; start: string; actions: (image: PhotoImage, close: () => void) => ReactNode; onClose: () => void }) {
  const [dialog, setDialog] = useState<HTMLDialogElement | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const grip = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const [shown, setShown] = useState(start);
  const [zoom, setZoom] = useState(1);
  const [filled, setFilled] = useState(false);
  useEffect(() => dialog?.showModal(), [dialog]);
  useEffect(() => {
    const changed = () => setFilled(document.fullscreenElement !== null);
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, []);
  const at = Math.max(0, images.findIndex(({ sha256 }) => sha256 === shown));
  const image = images[at];
  const go = (step: number) => {
    setShown(images[(at + step + images.length) % images.length].sha256);
    setZoom(1);
  };
  const magnify = (step: number) => setZoom((now) => ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, ZOOMS.indexOf(now) + step))]);
  const fill = () => void (document.fullscreenElement ? document.exitFullscreen() : dialog?.querySelector("[data-frame]")?.requestFullscreen().catch(() => undefined));
  const press = (event: KeyboardEvent) => {
    if (event.target instanceof HTMLInputElement || event.ctrlKey || event.metaKey || event.altKey) return;
    const work = { ArrowLeft: () => go(-1), ArrowRight: () => go(1), "+": () => magnify(1), "=": () => magnify(1), "-": () => magnify(-1), "0": () => setZoom(1), f: fill }[event.key];
    if (!work) return;
    event.preventDefault();
    work();
  };
  const drag = (event: PointerEvent) => {
    if (!grip.current || !stage.current) return;
    stage.current.scrollLeft = grip.current.left - (event.clientX - grip.current.x);
    stage.current.scrollTop = grip.current.top - (event.clientY - grip.current.y);
  };
  if (!image) return null;
  return (
    <dialog ref={setDialog} aria-labelledby="viewer-title" onKeyDown={press} onClose={onClose} className="m-auto h-[calc(100vh-1rem)] max-h-none w-[calc(100vw-1rem)] max-w-none flex-col overflow-hidden rounded-tile border border-edge bg-card text-ink backdrop:bg-shade/70 open:flex">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
        <div className="min-w-0">
          <h2 id="viewer-title" className="font-display text-xl font-semibold break-all">{image.name}</h2>
          <p className="text-sm text-soft" aria-live="polite">Picture {at + 1} of {images.length}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn" aria-label="Zoom out" disabled={zoom === ZOOMS[0]} onClick={() => magnify(-1)}>−</button>
          <button type="button" className="btn min-w-20" aria-label="Fit to the window" onClick={() => setZoom(1)}>{zoom === 1 ? "Fit" : `${zoom * 100}%`}</button>
          <button type="button" className="btn" aria-label="Zoom in" disabled={zoom === ZOOMS.at(-1)} onClick={() => magnify(1)}>+</button>
          <button type="button" className="btn" aria-keyshortcuts="f" onClick={fill}>Full screen</button>
          <button type="button" className="btn" autoFocus onClick={() => dialog?.close()}>Close</button>
        </div>
      </div>
      <div className="grid min-h-0 flex-1 grid-rows-[minmax(16rem,1fr)_auto] md:grid-cols-[minmax(0,1fr)_19rem] md:grid-rows-1">
        <div className="flex min-h-0 min-w-0 flex-col bg-paper">
          <div data-frame className="relative min-h-0 flex-1 bg-paper">
            <div
              ref={stage}
              data-stage
              className={`absolute inset-0 overflow-auto ${zoom > 1 ? "cursor-grab active:cursor-grabbing" : ""}`}
              onDoubleClick={() => setZoom(zoom === 1 ? 2 : 1)}
              onPointerDown={(event) => {
                if (zoom === 1 || event.pointerType !== "mouse" || !stage.current) return;
                grip.current = { x: event.clientX, y: event.clientY, left: stage.current.scrollLeft, top: stage.current.scrollTop };
                stage.current.setPointerCapture(event.pointerId);
              }}
              onPointerMove={drag}
              onPointerUp={() => (grip.current = null)}
            >
              <img key={image.sha256} draggable={false} src={photoUrl(image.sha256)} alt={image.name} className="m-auto block object-contain select-none" style={{ width: `${zoom * 100}%`, height: `${zoom * 100}%`, maxWidth: "none" }} />
            </div>
            {filled && <button type="button" className="btn absolute top-3 right-3" onClick={fill}>Exit full screen ({at + 1} of {images.length})</button>}
            {images.length > 1 && (
              <>
                <button type="button" aria-label="Previous picture" className="btn absolute top-1/2 left-3 size-12 -translate-y-1/2 text-xl" onClick={() => go(-1)}>‹</button>
                <button type="button" aria-label="Next picture" className="btn absolute top-1/2 right-3 size-12 -translate-y-1/2 text-xl" onClick={() => go(1)}>›</button>
              </>
            )}
          </div>
          <ul aria-label="All pictures" className="flex shrink-0 gap-2 overflow-x-auto border-t border-line p-2">
            {images.map((each, index) => (
              <li key={each.sha256} className="shrink-0">
                <button type="button" aria-label={`Show picture ${index + 1}`} aria-current={index === at} className={`block h-20 w-16 overflow-hidden rounded-tile border-2 ${index === at ? "border-cobalt" : "border-line"}`} onClick={() => (setShown(each.sha256), setZoom(1))}>
                  <img src={thumbUrl(each)} alt="" loading="lazy" decoding="async" className="size-full object-cover object-top" />
                </button>
              </li>
            ))}
          </ul>
        </div>
        <aside aria-label="About this picture" className="grid content-start gap-4 overflow-y-auto border-line p-4 max-md:border-t md:border-l">
          <div className="grid grid-cols-1 gap-2">{actions(image, () => dialog?.close())}</div>
          <Facts>
            <Fact name="Size">{image.width} × {image.height}, {fileSize(image.size)}</Fact>
            <Fact name="Imported">{day.format(image.addedAt)}</Fact>
            <Fact name="From">{image.origin === "picker" ? "The Google Photos picker" : "A file you chose"}</Fact>
            <Fact name="SHA-256">{image.sha256.slice(0, 16)}…</Fact>
          </Facts>
        </aside>
      </div>
    </dialog>
  );
}
