/* eslint-disable @next/next/no-img-element -- local pictures need no optimizing */
import { useCallback, useContext, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { modelOf, pictureUrl, type PreviewGallery } from "@/lib/previews";
import { SOURCE_LABEL } from "@/lib/prompts";
import { Pictures } from "../LoraPicture";
import { Rights } from "../training/shared";
import { CoverButton } from "./CoverButton";
import { Fact, Facts, FIELD, PageLink, plural } from "./shared";
import type { PreviewAct } from "./usePreviews";

const day = new Intl.DateTimeFormat("en", { dateStyle: "medium" });
const ZOOMS = [1, 1.5, 2, 3, 4];

interface Props {
  model: number;
  /** The LoRA on this computer that they belong to, by its content. */
  lora: string | null;
  /** A task that ends may have brought new pictures. */
  working: boolean;
  act: PreviewAct;
  inBrowser: boolean;
  /** Uses the LoRA that belongs to these pictures, or says why it can't be used. */
  use: { run: () => void; blocked: string | null; switchTo: string | null };
  /** Sets Women Studio up like one of the photographs. */
  onLook: (model: number, image: number) => void;
  onPrompt: (prompt: string) => void;
  onReference: (url: string) => void;
  onDataset: (id: string) => void;
  onClose: () => void;
}

export function Gallery({ model, lora, working, act, inBrowser, use, onLook, onPrompt, onReference, onDataset, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const grip = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const [gallery, setGallery] = useState<PreviewGallery | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [shown, setShown] = useState<number | null>(null);
  const [zoom, setZoom] = useState(1);
  const frame = useRef<HTMLDivElement>(null);
  const [filled, setFilled] = useState(false);
  const [chosen, setChosen] = useState<ReadonlySet<number> | null>(null);
  const [name, setName] = useState("");
  const [rights, setRights] = useState(false);
  const [making, setMaking] = useState(false);

  const read = useCallback(async () => {
    const response = await fetch(`/api/previews/gallery?model=${model}`, { cache: "no-store" }).catch(() => null);
    if (response?.ok) setGallery((await response.json()) as PreviewGallery);
    else setProblem("The pictures couldn’t be read. Try again.");
  }, [model]);
  useEffect(() => dialog.current?.showModal(), []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the answer arrives later
    void read();
  }, [read, working]);

  // The same photograph posted twice is shown once.
  const pictures = useMemo(() => { const all = gallery?.pictures ?? []; return all.filter(({ sameAs }) => sameAs === null || !all.some(({ id }) => id === sameAs)); }, [gallery]);
  const at = Math.max(0, pictures.findIndex(({ id }) => id === (shown ?? gallery?.cover?.id)));
  const image = pictures[at];
  const go = (step: number) => {
    if (pictures.length === 0) return;
    const next = (at + step + pictures.length) % pictures.length;
    setShown(pictures[next].id);
    setZoom(1);
    setNote(null);
  };
  useEffect(() => {
    const changed = () => setFilled(document.fullscreenElement !== null);
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, []);
  const fill = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void frame.current?.requestFullscreen().catch(() => setNote("This window can’t fill the screen."));
  };
  const magnify = (step: number) => setZoom((now) => ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, ZOOMS.indexOf(now) + step))]);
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
  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setNote(`${what} copied.`);
    } catch {
      setNote(`The browser blocked copying. Select the text to copy it: ${text}`);
    }
  };
  const leave = (work: () => void) => () => {
    dialog.current?.close();
    work();
  };
  const openFolder = async () => {
    if (!gallery) return;
    if (inBrowser) return copy(gallery.path, `A browser can’t open folders. The path ${gallery.path} was`);
    const response = await fetch("/desktop/open-previews", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model }) }).catch(() => null);
    if (!response?.ok) setNote("The folder couldn’t be opened.");
  };
  const change = async (action: string, body: object, done: string) => {
    const next = await act(action, body);
    setNote(next ? done : "That didn’t work. The reason is shown in the library.");
    if (next) await read();
  };
  const makeDataset = async () => {
    if (!chosen) return;
    setMaking(true);
    const response = await fetch("/api/training", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "collect", model, images: [...chosen], name, rights }) }).catch(() => null);
    const answer = (await response?.json().catch(() => null)) as { created?: string; error?: string } | null;
    setMaking(false);
    if (!response?.ok || !answer?.created) return setNote(answer?.error ?? "The dataset couldn’t be made. Try again.");
    leave(() => onDataset(answer.created!))();
  };
  const known = useContext(Pictures);
  const own = known !== null && Object.keys(known.covers).some((each) => each === lora || modelOf(each, known) === model);
  const album = known && Object.entries(known.albums ?? {}).find(([each]) => each === lora || modelOf(each, known) === model)?.[1];
  const like = async () => {
    const response = image && (await fetch("/api/prompts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "favorite", key: `photo-${image.id}`, on: !image.favorite }) }).catch(() => null));
    setNote(response?.ok ? (image!.favorite ? "Removed from your favorites." : "Added to your favorites in the Prompt Gallery.") : "That didn’t work. Try again.");
    if (response?.ok) await read();
  };
  const isCover = !own && gallery?.cover?.id === image?.id;
  const words = image?.prompt ?? image?.suggested?.prompt ?? null;
  const version = gallery?.versions.find(({ id }) => id === image?.versionId);
  const ready = pictures.filter(({ here, sameAs }) => here && sameAs === null);

  return (
    <dialog ref={dialog} aria-labelledby="gallery-title" className="m-auto h-[calc(100vh-1rem)] max-h-none w-[calc(100vw-1rem)] max-w-none flex-col overflow-hidden rounded-tile border border-edge bg-card text-ink backdrop:bg-shade/70 open:flex" onKeyDown={press} onClose={(event) => { event.stopPropagation(); onClose(); }}>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
        <div className="min-w-0">
          <h2 id="gallery-title" className="font-display text-xl font-semibold">{gallery?.name ?? "Pictures"}</h2>
          {image && <p className="text-sm text-soft" aria-live="polite">Picture {at + 1} of {pictures.length}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn" aria-label="Zoom out" disabled={zoom === ZOOMS[0]} onClick={() => magnify(-1)}>−</button>
          <button type="button" className="btn min-w-20" aria-label="Fit to the window" onClick={() => setZoom(1)}>{zoom === 1 ? "Fit" : `${zoom * 100}%`}</button>
          <button type="button" className="btn" aria-label="Zoom in" disabled={zoom === ZOOMS.at(-1)} onClick={() => magnify(1)}>+</button>
          <button type="button" className="btn" aria-keyshortcuts="f" onClick={fill}>Full screen</button>
          <button type="button" className="btn" autoFocus onClick={() => dialog.current?.close()}>Close</button>
        </div>
      </div>
      <div className="grid min-h-0 flex-1 grid-rows-[minmax(16rem,1fr)_minmax(0,1fr)] md:grid-cols-[minmax(0,1fr)_21rem] md:grid-rows-1">
        <div className="flex min-h-0 min-w-0 flex-col bg-paper">
          <div ref={frame} data-frame className="relative min-h-0 flex-1 bg-paper">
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
              {image?.here ? (
                <img key={image.id} draggable={false} src={pictureUrl(model, image)} alt={image.prompt ?? `${gallery!.name}, picture ${at + 1}`} className="m-auto block object-contain select-none" style={{ width: `${zoom * 100}%`, height: `${zoom * 100}%`, maxWidth: "none" }} />
              ) : (
                <p className="p-8 text-center">{!gallery ? (problem ?? "Reading the pictures.") : !image ? "Civitai has no pictures of this LoRA." : image.problem ? `This picture isn’t here: ${image.problem}` : "This picture isn’t on this computer yet. Choose “Refresh Civitai images”."}</p>
              )}
            </div>
            {filled && (
              <button type="button" className="btn absolute top-3 right-3" onClick={fill}>Exit full screen ({at + 1} of {pictures.length})</button>
            )}
            {pictures.length > 1 && (
              <>
                <button type="button" aria-label="Previous picture" className="btn absolute top-1/2 left-3 size-12 -translate-y-1/2 text-xl" onClick={() => go(-1)}>‹</button>
                <button type="button" aria-label="Next picture" className="btn absolute top-1/2 right-3 size-12 -translate-y-1/2 text-xl" onClick={() => go(1)}>›</button>
              </>
            )}
          </div>
          <ul aria-label="All pictures" className="flex shrink-0 gap-2 overflow-x-auto border-t border-line p-2">
            {pictures.map((each, index) => (
              <li key={each.id} className="relative shrink-0">
                <button type="button" aria-label={`Show picture ${index + 1}`} aria-current={index === at} className={`block h-20 w-16 overflow-hidden rounded-tile border-2 ${index === at ? "border-cobalt" : "border-line"}`} onClick={() => { setShown(each.id); setZoom(1); setNote(null); }}>
                  {each.here ? <img src={pictureUrl(model, each)} alt="" loading="lazy" decoding="async" className="size-full object-cover object-top" /> : <span className="text-sm text-clay">Missing</span>}
                </button>
                {chosen && each.here && each.sameAs === null && (
                  <input type="checkbox" aria-label={`Use picture ${index + 1} for training`} className="absolute top-1 left-1 size-5 accent-cobalt" checked={chosen.has(each.id)} onChange={({ target }) => {
                    const next = new Set(chosen);
                    if (target.checked) next.add(each.id);
                    else next.delete(each.id);
                    setChosen(next);
                  }} />
                )}
              </li>
            ))}
          </ul>
        </div>

        <aside aria-label="About this picture" className="grid min-h-0 content-start gap-4 overflow-y-auto border-line p-4 max-md:border-t md:border-l">
          <p role="status" className="rounded-tile bg-wash px-3 py-2 text-sm break-words empty:hidden">{note}</p>
          {chosen ? (
            <form className="grid gap-3" onSubmit={(event) => { event.preventDefault(); void makeDataset(); }}>
              <h3 className="font-display text-lg font-semibold">New training dataset</h3>
              <p className="text-sm">Choose pictures below. {chosen.size} of {ready.length} chosen. 15 to 30 different ones work best.</p>
              <div className="flex gap-2">
                <button type="button" className="btn" onClick={() => setChosen(new Set(ready.map(({ id }) => id)))}>All</button>
                <button type="button" className="btn" onClick={() => setChosen(new Set())}>None</button>
              </div>
              <label className="text-sm font-semibold">Name<input className={`${FIELD} mt-1 font-normal`} value={name} maxLength={40} onChange={({ target }) => setName(target.value)} /></label>
              <Rights checked={rights} onChange={setRights} />
              <p className="text-sm text-soft">It becomes a dataset of its own, made from the full-size originals. You review it, and nothing trains before you approve it.</p>
              <div className="flex flex-wrap gap-2">
                <button type="submit" className="btn btn-main" disabled={making || chosen.size === 0 || !name.trim() || !rights}>Create dataset</button>
                <button type="button" className="btn" onClick={() => setChosen(null)}>Cancel</button>
              </div>
            </form>
          ) : (
            gallery && (
              <>
                <div className="grid gap-2">
                  <button type="button" className="btn btn-main" disabled={use.blocked !== null} onClick={leave(use.run)}>Use this LoRA</button>
                  {use.blocked && <p className="text-sm">{use.blocked}</p>}
                  {use.switchTo && <p className="text-sm text-soft">It also chooses the checkpoint {use.switchTo}.</p>}
                </div>
                {image && (
                  <>
                    <div>
                      <h3 className="font-semibold">Prompt</h3>
                      <p className="mt-1 text-sm break-words whitespace-pre-wrap">{words ?? <span className="text-soft">Civitai has no prompt for this picture.</span>}</p>
                      {image.prompt && <p className="mt-1 text-sm text-soft">{SOURCE_LABEL.original}: as it was published with this photograph.</p>}
                      {!image.prompt && image.suggested && <p className="mt-1 text-sm text-soft">{SOURCE_LABEL[image.suggested.source]}. Civitai has no prompt for this picture.</p>}
                      <div className="mt-2 flex flex-wrap gap-2">
                        <button type="button" className="btn" disabled={!words} onClick={() => void copy(words!, "Prompt")}>Copy prompt</button>
                        <button type="button" className="btn" disabled={!words} onClick={leave(() => onPrompt(words!))}>Use prompt</button>
                      </div>
                      {image.negative && <p className="mt-2 text-sm break-words text-soft">Negative: {image.negative}</p>}
                    </div>
                    <div>
                      <h3 className="font-semibold">Details</h3>
                      <Facts>
                        <Fact name="Size">{image.width} × {image.height}</Fact>
                        {image.createdAt && <Fact name="Posted">{day.format(new Date(image.createdAt))}</Fact>}
                        <Fact name="Version">{version?.name ?? image.versionId}</Fact>
                        <Fact name="Base model">{version?.baseModel ?? "Unknown"}</Fact>
                        <Fact name="Trigger words">{version?.words.join(", ") || "None published"}</Fact>
                        <Fact name="Recommended strength">{gallery.strength ?? "Not stated"}</Fact>
                        {image.details.map(([name, value]) => <Fact key={name} name={name}>{value}</Fact>)}
                        <Fact name="Image ID">{image.id}</Fact>
                        <Fact name="Model ID">{gallery.id}</Fact>
                        <Fact name="Version ID">{image.versionId}</Fact>
                        {image.sameAs !== null && <Fact name="Duplicate">Same content as picture {pictures.findIndex(({ id }) => id === image.sameAs) + 1}, stored once</Fact>}
                      </Facts>
                      <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                        <PageLink href={image.original}>Open original image</PageLink>
                        <PageLink href={image.page}>Its page</PageLink>
                        <PageLink href={gallery.url}>Open Civitai page</PageLink>
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" className="btn border-cobalt text-cobalt" disabled={!image.here} title="Opens Women Studio with everything filled in from this photograph. You start the picture yourself." onClick={leave(() => onLook(model, image.sameAs ?? image.id))}>Use this look</button>
                      {image.favorite !== undefined && <button type="button" className={`btn ${image.favorite ? "text-clay" : ""}`} aria-pressed={image.favorite} onClick={() => void like()}>{image.favorite ? "♥ Favorite" : "Add to favorites"}</button>}
                      <button type="button" className="btn" disabled={!image.here} onClick={leave(() => onReference(pictureUrl(model, image)))}>Use as reference image</button>
                      <button type="button" className="btn" disabled={!image.here || isCover} onClick={() => void change("cover", { model, image: image.id, lora }, "This is the cover now.")}>{isCover ? "This is the cover" : "Set as cover"}</button>
                    </div>
                  </>
                )}
                {(lora || gallery.changed) && (
                  <div className="border-t border-line pt-4">
                    <h3 className="font-semibold">Cover image</h3>
                    {own && <p className="mt-1 text-sm text-soft">The cover is a picture you chose from this computer.</p>}
                    <div className="mt-2 flex flex-wrap gap-2">
                      {lora && <CoverButton sha256={lora} act={act} label="Choose a cover from this computer" onDone={(said) => setNote(said ?? "Your picture is the cover now.")}>Choose from this computer…</CoverButton>}
                      <button type="button" className="btn" disabled={!own && !gallery.changed} onClick={() => void change("restore-cover", { lora, model }, "The original cover is back.")}>Restore original cover</button>
                    </div>
                  </div>
                )}
                {album && <button type="button" className="btn" onClick={leave(() => { window.location.hash = `#/photos/${album}`; })}>Open Google Photos album</button>}
                <div className="flex flex-wrap gap-2 border-t border-line pt-4">
                  <button type="button" className="btn" disabled={ready.length === 0 || gallery.blocked !== null} onClick={() => { setChosen(new Set(ready.map(({ id }) => id))); setName(`${gallery.name} selection`); }}>Create training dataset</button>
                  <button type="button" className="btn" disabled={working} onClick={() => void change("refresh", { models: [model] }, "Asking Civitai for changes.")}>{working ? "Working…" : "Refresh Civitai images"}</button>
                  <button type="button" className="btn" onClick={() => void openFolder()}>Open image folder</button>
                </div>
                <p className="text-sm break-all text-soft">{plural(gallery.here, "picture")} in {gallery.path}</p>
              </>
            )
          )}
        </aside>
      </div>
    </dialog>
  );
}
