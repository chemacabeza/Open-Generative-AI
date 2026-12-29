/* eslint-disable @next/next/no-img-element -- the user's own files */
import { useContext, useEffect, useRef, useState, type DragEvent } from "react";
import type { LocalLora } from "@/lib/models";
import { LINK_STATE, personOf, photoUrl, thumbUrl, type PhotoAlbum, type PhotoImage } from "@/lib/photos";
import { modelOf } from "@/lib/previews";
import { namesOf } from "../library/describe";
import { Pictures } from "../LoraPicture";
import type { Confirmation } from "../ConfirmDialog";
import { FIELD, fileSize, plural } from "../library/shared";
import { alike } from "@/lib/quality";
import { AlbumCard, Heart } from "./AlbumCard";
import { AddLinks, AlbumCover, GooglePanel, LinkLora, MakeDataset, RenameAlbum } from "./dialogs";
import { PhotoViewer } from "./PhotoViewer";
import { usePhotos } from "./usePhotos";

const VIEWS = { all: "All albums and shared photos", favorites: "Favorites", recent: "Recently added", images: "Imported images", reference: "Reference images", datasets: "LoRA datasets" } as const;
type View = keyof typeof VIEWS;
const LINK = "font-medium text-cobalt underline underline-offset-4";
const SORTS = { name: "Name", date: "Album date", added: "Recently added", photographs: "Most photographs" } as const;
const SIZES = { small: ["Small", "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6"], medium: ["Medium", "grid-cols-2 md:grid-cols-3 xl:grid-cols-4 min-[100rem]:grid-cols-5"], large: ["Large", "grid-cols-1 sm:grid-cols-2 xl:grid-cols-3"] } as const;
interface Look { sort: keyof typeof SORTS; size: keyof typeof SIZES; list: boolean }
const LOOK = "azulejo.albums";
const START: Look = { sort: "name", size: "medium", list: false };
const readLook = (): Look => {
  try {
    return { ...START, ...(JSON.parse(localStorage.getItem(LOOK) ?? "{}") as Partial<Look>) };
  } catch {
    return START;
  }
};
/** The day Google shows for an album, such as "Dec 1 – 5" or "Nov 30, 2025". Without a year, it's the latest one before the link was read. */
function dateOf({ title, description, checkedAt, addedAt }: PhotoAlbum): number {
  const [, month, date, year] = /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* (\d{1,2})(?:[^,\d]*(?:[A-Z][a-z]+ )?\d{0,2})?(?:, (\d{4}))?/.exec(`${description} ${title ?? ""}`) ?? [];
  if (!month) return 0;
  const read = new Date(checkedAt ?? addedAt);
  const at = Date.parse(`${month} ${date}, ${year ?? read.getFullYear()}`);
  return !year && at > read.getTime() ? Date.parse(`${month} ${date}, ${read.getFullYear() - 1}`) : at;
}
const day = new Intl.DateTimeFormat("en", { dateStyle: "medium" });
const ACCEPT = "image/png,image/jpeg,image/webp,.zip,application/zip";

const show = (id: string | null) => {
  window.location.hash = id ? `#/photos/${id}` : "#/photos";
};

interface Props {
  /** The open album, from the address. */
  opened: string | null;
  loras: readonly LocalLora[];
  inBrowser: boolean;
  onReference: (url: string) => void;
  onDataset: (id: string) => void;
  onConfirm: (request: Confirmation) => void;
}

export function PhotosStudio({ opened, loras, inBrowser, onReference, onDataset, onConfirm }: Props) {
  const { state, problem, setProblem, act, importFiles, sending } = usePhotos();
  const known = useContext(Pictures);
  const [view, setView] = useState<View>("all");
  const [query, setQuery] = useState("");
  const [only, setOnly] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [adding, setAdding] = useState<"one" | "many" | null>(null);
  const [linking, setLinking] = useState<string | null>(null);
  const [collecting, setCollecting] = useState<PhotoImage[] | null>(null);
  const [changing, setChanging] = useState<{ what: "cover" | "name"; album: string } | null>(null);
  const [look, setLook] = useState<Look>(START);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- the server can't know what this browser remembers
  useEffect(() => setLook(readLook()), []);
  const arrange = (part: Partial<Look>) => {
    const next = { ...look, ...part };
    setLook(next);
    localStorage.setItem(LOOK, JSON.stringify(next));
  };
  const [viewing, setViewing] = useState<string | null>(null);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [over, setOver] = useState(false);
  const files = useRef<HTMLInputElement>(null);
  const target = useRef<string | null>(null);

  const heading = <h2 className="font-display text-2xl font-semibold">Google Photos</h2>;
  if (!state) return <>{heading}<p className="mt-4 text-soft">{problem ?? "Reading your photo library."}</p></>;

  const { albums, images } = state;
  const album = albums.find(({ id }) => id === opened) ?? null;
  const text = query.toLowerCase().trim();
  const has = (...parts: (string | null)[]) => parts.some((part) => part?.toLowerCase().includes(text));
  const loraName = (each: PhotoAlbum) => {
    const person = modelOf(each.lora ?? "", known);
    return (person === null ? null : namesOf(known!.models).get(person)) ?? loras.find(({ sha256 }) => sha256 === each.lora)?.name ?? null;
  };
  const shownAlbums = (view === "favorites" ? albums.filter(({ favorite }) => favorite) : view === "recent" ? [...albums].sort((a, b) => b.addedAt - a.addedAt).slice(0, 12) : albums).filter((each) => has(each.name, each.description, loraName(each)) && (!only || (only === "images" ? each.images.length > 0 : only === "lora" ? each.lora !== null : only === "none" ? each.lora === null : each.state === only)));
  const order: Record<Look["sort"], (a: PhotoAlbum, b: PhotoAlbum) => number> = { name: () => 0, date: (a, b) => dateOf(b) - dateOf(a), added: (a, b) => b.addedAt - a.addedAt, photographs: (a, b) => b.images.length - a.images.length };
  if (view !== "recent") shownAlbums.sort((a, b) => order[look.sort](a, b) || personOf(a.name).localeCompare(personOf(b.name)));
  const byContent = new Map(images.map((each) => [each.sha256, each]));
  const pool = album ? album.images.flatMap((each) => byContent.get(each) ?? []) : view === "favorites" ? images.filter(({ favorite }) => favorite) : view === "recent" ? images.slice(0, 60) : view === "reference" ? images.filter(({ reference }) => reference) : images;
  const shownImages = pool.filter(({ name }) => !text || has(name) || (!album && albums.some((each) => each.name.toLowerCase().includes(text) && each.images.some((sha256) => byContent.get(sha256)?.name === name))));
  // The same photograph in two sizes: only the better one is offered for a selection.
  const weaker = new Set(shownImages.filter((each, at) => each.quality && shownImages.some((other, place) => other !== each && other.quality && alike(each.quality!.print, other.quality.print) && (other.quality.score > each.quality!.score || (other.quality.score === each.quality!.score && place < at)))).map(({ sha256 }) => sha256));
  const good = shownImages.filter(({ sha256, quality }) => quality && quality.score >= 60 && !weaker.has(sha256));
  const picked = images.filter(({ sha256 }) => chosen.has(sha256));
  const ids = picked.map(({ sha256 }) => sha256);
  const showsAlbums = !album && ["all", "favorites", "recent"].includes(view);
  const showsImages = album !== null || !["all", "datasets"].includes(view);
  const busy = state.task !== null || sending !== null;
  const count = (each: View) => ({ all: albums.length, favorites: albums.filter(({ favorite }) => favorite).length + images.filter(({ favorite }) => favorite).length, recent: null, images: images.length, reference: images.filter(({ reference }) => reference).length, datasets: state.datasets.length })[each];

  const choose = (album: string | null) => {
    target.current = album;
    files.current?.click();
  };
  const take = (list: File[], album: string | null) => void importFiles(list, album);
  const go = (id: string | null) => {
    setChosen(new Set());
    show(id);
  };
  const reference = async (image: PhotoImage) => {
    await act("reference", { images: [image.sha256], on: true });
    onReference(photoUrl(image.sha256));
  };
  const copy = async (url: string, what: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setNote(`${what} copied.`);
    } catch {
      setNote(`The browser blocked copying. Select the text to copy it: ${url}`);
    }
  };
  const download = (list: PhotoImage[]) => {
    for (const { sha256, name } of list) Object.assign(document.createElement("a"), { href: `${photoUrl(sha256)}&save=1`, download: name }).click();
  };
  const forget = (each: PhotoAlbum) =>
    onConfirm({ title: `Remove ${each.name} from your library?`, body: "The album in Google Photos isn’t changed or deleted. Pictures that were imported from it stay under Imported images.", action: "Remove from library", risky: true, onConfirm: () => void act("remove", { album: each.id }).then((done) => done && album && go(null)) });
  const erase = (list: PhotoImage[]) =>
    onConfirm({ title: `Delete ${plural(list.length, "picture")} from this computer?`, body: "This deletes the studio’s copies. The originals in Google Photos stay, and so do training datasets made from these pictures.", action: "Delete", risky: true, onConfirm: () => void act("delete", { images: list.map(({ sha256 }) => sha256) }).then(() => setChosen(new Set())) });
  const openFolder = async () => {
    if (inBrowser) return copy(state.folder, `A browser can’t open folders. The path ${state.folder} was`);
    const response = await fetch("/desktop/open-photos", { method: "POST" }).catch(() => null);
    if (!response?.ok) setNote("The folder couldn’t be opened.");
  };
  const drop = {
    onDragOver: (event: DragEvent) => { event.preventDefault(); setOver(event.dataTransfer.types.includes("Files")); },
    onDragLeave: (event: DragEvent) => event.currentTarget === event.target && setOver(false),
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      setOver(false);
      const list = [...event.dataTransfer.files];
      const link = event.dataTransfer.getData("text/plain");
      if (list.length > 0) take(list, album?.id ?? null);
      else if (link) void act("add-links", { text: link });
    },
  };
  const how = (
    <details className="mt-2 text-sm">
      <summary className={`w-fit cursor-pointer ${LINK}`}>How do I get the pictures of an album?</summary>
      <p className="mt-1 max-w-prose leading-relaxed">Google lets no app read a shared album. Open the album in Google Photos, choose <strong>Download all</strong> in its menu (⋮), and drop the ZIP file here. You can also select photos from your own Google account above, or drop single pictures.</p>
    </details>
  );

  return (
    <div {...drop} className={`min-h-[70vh] rounded-xl ${over ? "outline-3 outline-offset-8 outline-cobalt outline-dashed" : ""}`}>
      <input ref={files} type="file" aria-label="Pictures or ZIP files to import" className="sr-only" tabIndex={-1} accept={ACCEPT} multiple onChange={({ target: field }) => {
        take([...(field.files ?? [])], target.current);
        field.value = "";
      }} />
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto">{heading}</div>
        <button type="button" className="btn btn-main" onClick={() => setAdding("one")}>Add Google Photos link</button>
        <button type="button" className="btn" onClick={() => setAdding("many")}>Import multiple links</button>
        <button type="button" className="btn" disabled={busy || albums.length === 0} title="Reads the titles and covers of all links again" onClick={() => void act("check")}>Refresh library</button>
        <button type="button" className="btn" onClick={() => void openFolder()}>Open local folder</button>
      </div>
      <p className="mt-1 text-sm text-soft">{plural(albums.length, "link")}, {plural(images.length, "picture")} on this computer, {fileSize(state.bytes)}. Private to this computer, and imported pictures work offline.</p>

      {[state.problem, problem].filter(Boolean).map((each) => <p key={each} role="alert" className="mt-4 rounded-tile border border-clay bg-clay-wash px-4 py-3 break-words">{each}</p>)}
      <p role="status" className="mt-3 rounded-tile bg-wash px-3 py-2 text-sm break-words empty:hidden">{note}</p>
      {(state.problems.length > 0 || state.result) && (
        <div role="status" aria-label="Last import" className="mt-3 rounded-tile border border-line bg-card px-4 py-3 text-sm">
          {state.result && <p className="font-medium">{plural(state.result.added, "new picture")}. {state.result.duplicates > 0 && `${plural(state.result.duplicates, "picture was", "pictures were")} here already and stored once. `}{state.result.skipped.length > 0 && `${state.result.skipped.length} left out.`}</p>}
          <ul className="mt-1 max-h-40 list-disc overflow-y-auto pl-5 text-clay">
            {state.problems.map((each, at) => <li key={at}>{each}</li>)}
            {state.result?.skipped.map(({ name, reason }, at) => <li key={`s${at}`} className="break-all">{name}: {reason}</li>)}
          </ul>
          <button type="button" className={`mt-1 ${LINK}`} onClick={() => void act("dismiss")}>Dismiss</button>
        </div>
      )}
      {(sending || state.task) && (
        <div role="status" aria-label="Progress" className="mt-3 rounded-tile border border-line bg-card px-4 py-3 text-sm">
          <p className="font-medium break-all">{sending ? `Importing ${sending.name}` : `${state.task!.label}${state.task!.total > 0 ? `, ${state.task!.done} of ${state.task!.total}` : ""}`}</p>
          <div className="mt-1 flex items-center gap-3">
            <progress className="h-2 w-full" aria-label="Import progress" {...(sending ? { value: sending.done, max: Math.max(1, sending.total) } : state.task!.total > 0 && { value: state.task!.done, max: state.task!.total })} />
            {!sending && <button type="button" className="btn shrink-0" onClick={() => void act("cancel")}>Stop</button>}
          </div>
        </div>
      )}
      {inBrowser ? <div className="mt-4"><GooglePanel state={state} act={act} album={album} onProblem={setProblem} /></div> : <p className="mt-4 text-sm text-soft">Google allows its sign-in only in a browser. To select photos from your account, use Open Generative AI in the browser. Everything else works here.</p>}

      {album ? (
        <AlbumHead key={album.id} album={album} lora={loraName(album)} act={act} onBack={() => go(null)} onImport={() => choose(album.id)} onLora={() => setLinking(album.id)} onCopy={() => void copy(album.url, "Link")} onRemove={() => forget(album)} />
      ) : (
        <div role="group" aria-label="Sections" className="mt-5 flex flex-wrap gap-1">
          {(Object.keys(VIEWS) as View[]).map((each) => (
            <button key={each} type="button" aria-pressed={view === each} className={`btn ${view === each ? "border-cobalt bg-wash text-cobalt-deep" : ""}`} onClick={() => (setView(each), setChosen(new Set()))}>
              {VIEWS[each]}{count(each) !== null && ` (${count(each)})`}
            </button>
          ))}
        </div>
      )}

      {(album || view !== "datasets") && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <input type="search" aria-label="Search photos and albums" className={`${FIELD} max-w-80 flex-1 basis-48`} placeholder={album ? "Search these pictures" : "Search by name"} value={query} onChange={({ target }) => setQuery(target.value)} />
          {showsAlbums && (
            <label className="flex items-center gap-2 text-sm">
              <span className="font-semibold">Show</span>
              <select aria-label="Show albums" className="min-h-10 rounded-tile border border-edge bg-card px-3" value={only} onChange={({ target }) => setOnly(target.value)}>
                <option value="">Everything</option>
                <option value="images">With imported pictures</option>
                <option value="lora">Linked to a LoRA</option>
                <option value="none">Without a LoRA</option>
                <option value="open">Links that open</option>
                <option value="sign-in">Links that ask for a sign-in</option>
                <option value="gone">Links that stopped working</option>
              </select>
            </label>
          )}
          {showsAlbums && (
            <>
              <label className="flex items-center gap-2 text-sm">
                <span className="font-semibold">Sort by</span>
                <select className="min-h-10 rounded-tile border border-edge bg-card px-3" value={look.sort} onChange={({ target }) => arrange({ sort: target.value as Look["sort"] })}>
                  {Object.entries(SORTS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                </select>
              </label>
              <div role="group" aria-label="Show as" className="flex">
                {[false, true].map((list) => <button key={String(list)} type="button" aria-pressed={look.list === list} className={`btn ${look.list === list ? "border-cobalt bg-wash text-cobalt-deep" : ""}`} onClick={() => arrange({ list })}>{list ? "List" : "Grid"}</button>)}
              </div>
              {!look.list && (
                <div role="group" aria-label="Picture size" className="flex">
                  {(Object.keys(SIZES) as Look["size"][]).map((size) => <button key={size} type="button" aria-pressed={look.size === size} className={`btn px-2.5 ${look.size === size ? "border-cobalt bg-wash text-cobalt-deep" : ""}`} onClick={() => arrange({ size })}>{SIZES[size][0]}</button>)}
                </div>
              )}
            </>
          )}
          {!album && <button type="button" className="btn" onClick={() => choose(null)}>Import pictures or ZIP files</button>}
        </div>
      )}
      {(album || view === "images" || view === "all") && how}

      {showsAlbums && (
        <>
          {albums.length === 0 && <p className="mt-5">No links yet. Add a Google Photos link, or import several at once.</p>}
          {albums.length > 0 && shownAlbums.length === 0 && view !== "favorites" && <p className="mt-5">No album matches.</p>}
          <ul aria-label="Albums" className={look.list ? "mt-4 grid gap-3" : `mt-3 -mx-2 grid ${SIZES[look.size][1]}`}>
            {shownAlbums.map((each) => (
              <AlbumCard key={each.id} album={each} lora={loraName(each)} list={look.list} onGallery={() => go(each.id)} onFavorite={() => void act("update", { album: each.id, favorite: !each.favorite })} onImport={() => choose(each.id)} onCover={() => setChanging({ what: "cover", album: each.id })} onRename={() => setChanging({ what: "name", album: each.id })} onLora={() => setLinking(each.id)} onRemove={() => forget(each)} />
            ))}
          </ul>
        </>
      )}

      {showsImages && (
        <section aria-label="Pictures" className="mt-5">
          {(!showsAlbums || shownImages.length > 0) && (
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="mr-auto font-display text-lg font-semibold">{plural(shownImages.length, "picture")}</h3>
              {good.length > 0 && good.length < shownImages.length && <button type="button" className="btn" title="Leaves out blurry, dark and repeated ones" onClick={() => setChosen(new Set(good.map(({ sha256 }) => sha256)))}>Select good ones ({good.length})</button>}
              {shownImages.length > 0 && <button type="button" className="btn" onClick={() => setChosen(new Set(chosen.size > 0 ? [] : shownImages.map(({ sha256 }) => sha256)))}>{chosen.size > 0 ? "Select none" : "Select all"}</button>}
            </div>
          )}
          {chosen.size > 0 && (
            <div role="group" aria-label="Selected pictures" className="sticky top-2 z-10 mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-cobalt bg-card p-3 shadow-lg">
              <span className="mr-auto font-medium">{picked.length} selected</span>
              <button type="button" className="btn btn-main" onClick={() => setCollecting(picked)}>Add to training dataset</button>
              <button type="button" className="btn" disabled={picked.length !== 1} title={picked.length === 1 ? undefined : "Choose one picture"} onClick={() => void reference(picked[0])}>Use for image-to-image</button>
              <button type="button" className="btn" onClick={() => void act("favorite", { images: ids, on: !picked.every(({ favorite }) => favorite) })}>{picked.every(({ favorite }) => favorite) ? "Remove from favorites" : "Add to favorites"}</button>
              <button type="button" className="btn" onClick={() => download(picked)}>Save copies</button>
              <select aria-label="Move into album" className="min-h-10 max-w-48 rounded-tile border border-edge bg-card px-3 text-sm" value="" onChange={({ target }) => void act("assign", { images: ids, album: target.value, on: true })}>
                <option value="">Put into album…</option>
                {albums.map((each) => <option key={each.id} value={each.id}>{each.name}</option>)}
              </select>
              {album && <button type="button" className="btn" onClick={() => void act("assign", { images: ids, album: album.id, on: false }).then(() => setChosen(new Set()))}>Take out of this album</button>}
              <button type="button" className="btn btn-risk" onClick={() => erase(picked)}>Delete</button>
            </div>
          )}
          {shownImages.length === 0 && !showsAlbums && (
            <p className="mt-2 rounded-xl border border-dashed border-edge bg-card p-8 text-center">{view === "reference" && !album ? "Pictures you use as a reference appear here." : pool.length > 0 ? "No picture matches." : "No pictures yet. Drop pictures or a ZIP file here."}</p>
          )}
          <ul aria-label="Imported pictures" className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(min(45%,12rem),1fr))] gap-3">
            {shownImages.map((each) => (
              <li key={each.sha256} className={`group relative overflow-hidden rounded-xl border bg-card shadow-sm transition hover:shadow-lg ${chosen.has(each.sha256) ? "border-cobalt ring-2 ring-cobalt" : "border-line"} [contain-intrinsic-size:auto_16rem] [content-visibility:auto]`}>
                <button type="button" aria-label={`Open ${each.name}`} className="block w-full outline-offset-[-3px]!" onClick={() => setViewing(each.sha256)}>
                  <img src={thumbUrl(each)} alt="" loading="lazy" decoding="async" className="aspect-[3/4] w-full bg-wash object-cover object-top" />
                </button>
                <label className="absolute top-2 left-2 flex size-8 items-center justify-center rounded-full bg-card/90 shadow">
                  <input type="checkbox" className="size-4 accent-cobalt" aria-label={`Select ${each.name}`} checked={chosen.has(each.sha256)} onChange={({ target }) => setChosen((now) => {
                    const next = new Set(now);
                    if (target.checked) next.add(each.sha256);
                    else next.delete(each.sha256);
                    return next;
                  })} />
                </label>
                {each.quality && (each.quality.notes.length > 0 || weaker.has(each.sha256)) && <p className="px-2 py-1.5 text-xs text-soft">{[weaker.has(each.sha256) && "Repeated", ...each.quality.notes].filter(Boolean).join(", ")}</p>}
                <span className="absolute top-2 right-2"><Heart on={each.favorite} label={`Favorite ${each.name}`} onClick={() => void act("favorite", { images: [each.sha256], on: !each.favorite })} /></span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!album && view === "datasets" && (
        <section aria-label="LoRA datasets" className="mt-5">
          {state.datasets.length === 0 ? <p>No datasets from this library yet. Select pictures, then choose “Add to training dataset”.</p> : (
            <ul className="divide-y divide-line border-y border-line">
              {state.datasets.map(({ id, images, approved }) => (
                <li key={id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <span><strong>{id}</strong> <span className="text-sm text-soft">{plural(images, "picture")}, {approved ? "approved" : "needs your review"}</span></span>
                  <button type="button" className="btn" onClick={() => onDataset(id)}>Review in the LoRA Training Studio</button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {adding && <AddLinks many={adding === "many"} act={act} onSaid={setNote} onClose={() => setAdding(null)} />}
      {linking && albums.some(({ id }) => id === linking) && <LinkLora album={albums.find(({ id }) => id === linking)!} loras={loras} act={act} onClose={() => setLinking(null)} />}
      {changing && albums.some(({ id }) => id === changing.album) && (changing.what === "name"
        ? <RenameAlbum album={albums.find(({ id }) => id === changing.album)!} act={act} onClose={() => setChanging(null)} />
        : <AlbumCover album={albums.find(({ id }) => id === changing.album)!} images={images} act={act} onImport={() => choose(changing.album)} onClose={() => setChanging(null)} />)}
      {collecting && <MakeDataset images={collecting} album={album?.id ?? null} suggested={(album ?? albums.find(({ images }) => images.includes(collecting[0]?.sha256)))?.name.split(":").at(-1)!.trim() ?? ""} state={state} act={act} onMade={onDataset} onClose={() => setCollecting(null)} />}
      {viewing && shownImages.length > 0 && (
        <PhotoViewer images={shownImages} start={viewing} onClose={() => setViewing(null)} actions={(image, close) => (
          <>
            <button type="button" className="btn btn-main" onClick={() => (close(), void reference(image))}>Use as reference image</button>
            <button type="button" className="btn" onClick={() => (close(), setCollecting([image]))}>Add to training dataset</button>
            {album && <button type="button" className="btn" disabled={album.ownCover && (album.cover ?? "").includes(image.sha256)} onClick={() => void act("update", { album: album.id, cover: image.sha256 })}>{album.ownCover && (album.cover ?? "").includes(image.sha256) ? "This is the cover" : "Change cover to this"}</button>}
            <button type="button" className="btn" aria-pressed={image.favorite} onClick={() => void act("favorite", { images: [image.sha256], on: !image.favorite })}>{image.favorite ? "Remove from favorites" : "Add to favorites"}</button>
            <a className="btn" href={photoUrl(image.sha256)} target="_blank" rel="noreferrer">Open original image</a>
            <button type="button" className="btn" onClick={() => download([image])}>Save a copy</button>
          </>
        )} />
      )}
    </div>
  );
}

const TONE = { waiting: "text-soft", open: "text-cobalt-deep", "sign-in": "text-clay", gone: "text-clay", unreachable: "text-clay" } as const;

function AlbumHead({ album, lora, act, onBack, onImport, onLora, onCopy, onRemove }: { album: PhotoAlbum; lora: string | null; act: ReturnType<typeof usePhotos>["act"]; onBack: () => void; onImport: () => void; onLora: () => void; onCopy: () => void; onRemove: () => void }) {
  const [name, setName] = useState(album.name);
  const [description, setDescription] = useState(album.description);
  return (
    <section aria-label="Album" className="mt-5">
      <button type="button" className="btn" onClick={onBack}>Back to all albums</button>
      <div className="mt-3 flex flex-wrap gap-5 rounded-xl border border-line bg-card p-4">
        {album.cover ? <img src={album.cover} alt="" className="aspect-[3/4] w-52 rounded-xl bg-wash object-cover object-[50%_20%]" /> : <span aria-hidden className="motif block aspect-[3/4] w-52 rounded-xl bg-wash" />}
        <form className="grid min-w-0 flex-1 basis-72 content-start gap-3" onSubmit={(event) => { event.preventDefault(); void act("update", { album: album.id, name, description }); }}>
          <label className="text-sm font-semibold">Name<input className={`${FIELD} mt-1 font-normal`} maxLength={120} value={name} onChange={({ target }) => setName(target.value)} /></label>
          <label className="text-sm font-semibold">Description<textarea rows={2} className={`${FIELD} mt-1 block py-2 font-normal`} maxLength={1000} value={description} onChange={({ target }) => setDescription(target.value)} /></label>
          <button type="submit" className="btn w-fit" disabled={name === album.name && description === album.description}>Save</button>
        </form>
        <div className="grid basis-56 content-start gap-2">
          <a href={album.url} target="_blank" rel="noreferrer" className="btn btn-main">Open Album</a>
          <button type="button" className="btn" onClick={onImport}>Import Photos</button>
          <button type="button" className="btn" onClick={onLora}>{lora ? `LoRA: ${lora}` : "Associate LoRA"}</button>
          <div className="flex flex-wrap gap-x-4 text-sm">
            <button type="button" className={`min-h-8 ${LINK}`} onClick={onCopy}>Copy link</button>
            <button type="button" className={`min-h-8 ${LINK}`} onClick={() => void act("check", { albums: [album.id] })}>Check link</button>
            {album.ownCover && <button type="button" className={`min-h-8 ${LINK}`} onClick={() => void act("update", { album: album.id, cover: null })}>Restore cover</button>}
            <button type="button" className="min-h-8 font-medium text-clay underline underline-offset-4" onClick={onRemove}>Remove from library</button>
          </div>
        </div>
        <p className={`basis-full text-sm ${TONE[album.state]}`}>{LINK_STATE[album.state]}.{album.checkedAt && ` Checked ${day.format(album.checkedAt)}.`} <span className="text-soft">Google doesn’t tell apps how many pictures an album has.</span></p>
      </div>
    </section>
  );
}
