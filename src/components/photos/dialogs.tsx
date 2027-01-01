/* eslint-disable @next/next/no-img-element -- the user's own files */
import { useEffect, useId, useState, type ReactNode } from "react";
import { linksIn, personOf, thumbUrl, type PhotoAlbum, type PhotoImage, type PhotosState } from "@/lib/photos";
import type { LocalLora } from "@/lib/models";
import { LoraPicture } from "../LoraPicture";
import { FIELD, plural } from "../library/shared";
import { Rights } from "../training/shared";
import type { PhotoAct } from "./usePhotos";

export function Dialog({ title, wide, children, onClose }: { title: string; wide?: boolean | "full"; children: (close: () => void) => ReactNode; onClose: () => void }) {
  const [dialog, setDialog] = useState<HTMLDialogElement | null>(null);
  const id = useId(); // one may open on top of another
  useEffect(() => dialog?.showModal(), [dialog]);
  return (
    <dialog ref={setDialog} aria-labelledby={id} onClose={(event) => event.target === event.currentTarget && onClose()} className={`m-auto max-h-[calc(100vh-2rem)] ${wide === "full" ? "w-[min(84rem,calc(100vw-2rem))]" : wide ? "w-[min(44rem,calc(100vw-2rem))]" : "w-[min(32rem,calc(100vw-2rem))]"} overflow-y-auto rounded-xl border border-edge bg-card p-5 text-ink backdrop:bg-shade/55 sm:p-6`}>
      <h2 id={id} className="font-display text-xl font-semibold">{title}</h2>
      {children(() => dialog?.close())}
    </dialog>
  );
}

export function AddLinks({ many, act, onSaid, onClose }: { many: boolean; act: PhotoAct; onSaid: (text: string) => void; onClose: () => void }) {
  const [text, setText] = useState("");
  const { links, repeated } = linksIn(text);
  return (
    <Dialog title={many ? "Import multiple links" : "Add Google Photos link"} onClose={onClose}>
      {(close) => (
        <form className="mt-3 grid gap-3" onSubmit={(event) => {
          event.preventDefault();
          void act("add-links", { text }).then((next) => {
            if (!next) return;
            const { added = 0, known = 0 } = next.said ?? {};
            onSaid(`${plural(added, "link")} added.${known > 0 ? ` ${plural(known, "link was", "links were")} already there, so nothing is there twice.` : ""}`);
            close();
          });
        }}>
          <label className="text-sm font-semibold">
            {many ? "Links, in any kind of text" : "Link"}
            {many ? <textarea autoFocus rows={8} className={`${FIELD} mt-1 block py-2 font-normal`} placeholder="https://photos.app.goo.gl/…" value={text} onChange={({ target }) => setText(target.value)} /> : <input autoFocus className={`${FIELD} mt-1 font-normal`} placeholder="https://photos.app.goo.gl/…" value={text} onChange={({ target }) => setText(target.value)} />}
          </label>
          <p role="status" className="text-sm text-soft">{text.trim() && (links.length === 0 ? "That isn’t a Google Photos link." : `${plural(links.length, "link")} found${repeated > 0 ? `, and ${repeated} repeated` : ""}.`)}</p>
          <p className="text-sm text-soft">The studio opens each link once, like any visitor, to read its title and cover. The links stay on this computer.</p>
          <div className="flex gap-2">
            <button type="submit" className="btn btn-main" disabled={links.length === 0}>{many ? "Import links" : "Add link"}</button>
            <button type="button" className="btn" onClick={close}>Cancel</button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

/** The name of an album in this library. The one in Google Photos stays. */
export function RenameAlbum({ album, act, onClose }: { album: PhotoAlbum; act: PhotoAct; onClose: () => void }) {
  return (
    <Dialog title={`Rename ${album.name}`} onClose={onClose}>
      {(close) => (
        <form className="mt-3 grid gap-3" onSubmit={(event) => {
          event.preventDefault();
          void act("update", { album: album.id, name: new FormData(event.currentTarget).get("name") }).then(close);
        }}>
          <label className="text-sm font-semibold">Name of the character or album<input name="name" autoFocus maxLength={120} className={`${FIELD} mt-1 font-normal`} defaultValue={personOf(album.name)} /></label>
          <p className="text-sm text-soft">Without a name, the title from Google Photos is used. Nothing changes in Google Photos.</p>
          <div className="flex gap-2">
            <button type="submit" className="btn btn-main">Rename</button>
            <button type="button" className="btn" onClick={close}>Cancel</button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

/** Which photograph stands for an album. */
export function AlbumCover({ album, images, act, onImport, onClose }: { album: PhotoAlbum; images: readonly PhotoImage[]; act: PhotoAct; onImport: () => void; onClose: () => void }) {
  const mine = album.images.flatMap((sha256) => images.find((each) => each.sha256 === sha256) ?? []).sort((a, b) => (b.quality?.score ?? 0) - (a.quality?.score ?? 0));
  return (
    <Dialog wide title={`Cover of ${album.name}`} onClose={onClose}>
      {(close) => (
        <>
          <p className="mt-2 text-sm text-soft">{mine.length > 0 ? "The best portraits come first. Your choice stays until you change it." : "Google gives apps only one small cover per album. Import photographs to choose among them."}</p>
          <ul aria-label="Photographs of this album" className="mt-3 grid max-h-[60vh] grid-cols-3 gap-3 overflow-y-auto p-1 sm:grid-cols-4">
            {mine.map((image) => (
              <li key={image.sha256}>
                <button type="button" aria-label={`Use ${image.name} as the cover`} className="block w-full overflow-hidden rounded-xl border border-line hover:border-cobalt" onClick={() => void act("update", { album: album.id, cover: image.sha256 }).then(close)}>
                  <img src={thumbUrl(image)} alt="" loading="lazy" decoding="async" className="aspect-[3/4] w-full bg-wash object-cover object-top" />
                  {image.quality && <span className="block p-1.5 text-xs text-soft">{image.quality.notes.length > 0 ? image.quality.notes.join(", ") : "Good portrait"}</span>}
                </button>
              </li>
            ))}
          </ul>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className="btn" onClick={() => (close(), onImport())}>Import photographs</button>
            {album.ownCover && <button type="button" className="btn" onClick={() => void act("update", { album: album.id, cover: null }).then(close)}>Restore automatic cover</button>}
            <button type="button" className="btn" onClick={close}>Cancel</button>
          </div>
        </>
      )}
    </Dialog>
  );
}

const plain = (text: string) => text.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, " ").trim();
/** A LoRA whose name has a word of the album's name comes first. It is only a suggestion. */
const fits = (album: PhotoAlbum, lora: LocalLora) => plain(album.name.split(":").at(-1)!).split(" ").some((word) => word.length > 2 && plain(lora.name).split(" ").includes(word));

export function LinkLora({ album, loras, act, onClose }: { album: PhotoAlbum; loras: readonly LocalLora[]; act: PhotoAct; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState(album.lora);
  const [cover, setCover] = useState(false);
  const words = plain(query);
  const shown = loras.filter(({ name }) => plain(name).includes(words)).sort((a, b) => Number(fits(album, b)) - Number(fits(album, a)) || a.name.localeCompare(b.name));
  const picture = album.images[0];
  return (
    <Dialog wide title={`Link ${album.name} to a LoRA`} onClose={onClose}>
      {(close) => (
        <>
          <input type="search" aria-label="Search LoRAs" className={`${FIELD} mt-3`} placeholder="Search by name" value={query} onChange={({ target }) => setQuery(target.value)} />
          <ul aria-label="LoRAs" className="mt-3 grid max-h-[50vh] grid-cols-2 gap-3 overflow-y-auto p-1 sm:grid-cols-4">
            {shown.map((lora) => (
              <li key={lora.sha256}>
                <button type="button" aria-pressed={chosen === lora.sha256} className={`block w-full overflow-hidden rounded-lg border text-left ${chosen === lora.sha256 ? "border-cobalt ring-2 ring-cobalt" : "border-line"}`} onClick={() => setChosen(lora.sha256)}>
                  <LoraPicture lora={lora} className="aspect-[4/5] w-full" />
                  <span className="block p-2 text-sm font-medium break-words">{lora.name}{fits(album, lora) && <span className="block font-normal text-cobalt-deep">Similar name</span>}</span>
                </button>
              </li>
            ))}
          </ul>
          {shown.length === 0 && <p className="mt-3">{loras.length === 0 ? "No LoRAs were found on this computer." : "No LoRA has that name."}</p>}
          {(picture || album.cover) && chosen && (
            <label className="mt-3 flex items-center gap-2 text-sm">
              <input type="checkbox" className="size-4 accent-cobalt" checked={cover} onChange={({ target }) => setCover(target.checked)} />
              Also show this album’s cover on the LoRA. You can restore its original cover at any time.
            </label>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className="btn btn-main" disabled={!chosen} onClick={async () => {
              if (!(await act("update", { album: album.id, lora: chosen }))) return close();
              if (cover) await act("lora-cover", { lora: chosen, album: album.id });
              close();
            }}>Link to LoRA</button>
            {album.lora && <button type="button" className="btn" onClick={() => void act("update", { album: album.id, lora: null }).then(close)}>Remove the link</button>}
            <button type="button" className="btn" onClick={close}>Cancel</button>
          </div>
        </>
      )}
    </Dialog>
  );
}

export function MakeDataset({ images, album, suggested, state, act, onMade, onClose }: { images: PhotoImage[]; album: string | null; suggested: string; state: PhotosState; act: PhotoAct; onMade: (id: string) => void; onClose: () => void }) {
  const [into, setInto] = useState("");
  const [name, setName] = useState(suggested);
  const [subject, setSubject] = useState("woman");
  const [rights, setRights] = useState(false);
  const [personal, setPersonal] = useState(false);
  const [working, setWorking] = useState(false);
  const picked = images.some(({ origin }) => origin === "picker");
  return (
    <Dialog title="Add to training dataset" onClose={onClose}>
      {(close) => (
        <form className="mt-3 grid gap-3" onSubmit={async (event) => {
          event.preventDefault();
          setWorking(true);
          const next = await act("dataset", { images: images.map(({ sha256 }) => sha256), dataset: into || null, name, subject, rights, personal, album });
          setWorking(false);
          close();
          if (next?.said?.created) onMade(next.said.created);
        }}>
          <p className="text-sm">{plural(images.length, "picture")} chosen. 15 to 30 different ones of one subject work best.</p>
          <label className="text-sm font-semibold">
            Dataset
            <select className={`${FIELD} mt-1 font-normal`} value={into} onChange={({ target }) => setInto(target.value)}>
              <option value="">A new one</option>
              {state.datasets.map(({ id, images }) => <option key={id} value={id}>{id} ({images})</option>)}
            </select>
          </label>
          {!into && (
            <>
              <label className="text-sm font-semibold">Name<input className={`${FIELD} mt-1 font-normal`} maxLength={40} value={name} onChange={({ target }) => setName(target.value)} /></label>
              <label className="text-sm font-semibold">What it shows<input className={`${FIELD} mt-1 font-normal`} maxLength={40} value={subject} onChange={({ target }) => setSubject(target.value)} /></label>
            </>
          )}
          <Rights checked={rights} onChange={setRights} />
          {picked && (
            <label className="flex items-start gap-2 leading-relaxed">
              <input type="checkbox" className="mt-1.5 size-4 shrink-0 accent-cobalt" checked={personal} onChange={({ target }) => setPersonal(target.checked)} />
              <span>This LoRA is for my own use, and I won’t publish it. Google’s rules allow no other model to be trained with pictures from its picker.</span>
            </label>
          )}
          <p className="text-sm text-soft">You review every picture next. Nothing trains before you approve the dataset and start it.</p>
          <div className="flex gap-2">
            <button type="submit" className="btn btn-main" disabled={working || !rights || (picked && !personal) || (!into && (!name.trim() || !subject.trim()))}>{working ? "Copying…" : into ? "Add pictures" : "Create dataset"}</button>
            <button type="button" className="btn" onClick={close}>Cancel</button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

/** Everything about the connection to Google, with how to get the user's own OAuth client. */
export function GooglePanel({ state, act, album, onProblem }: { state: PhotosState; act: PhotoAct; album: PhotoAlbum | null; onProblem: (text: string) => void }) {
  const { google } = state;
  const [open, setOpen] = useState(false);
  const [id, setId] = useState("");
  const [secret, setSecret] = useState("");
  const [callback] = useState(() => `${window.location.origin}/api/photos/google/callback`);
  const LINK = "font-medium text-cobalt underline underline-offset-4";
  const CONNECT = "/api/photos/google/connect";
  const pick = async () => {
    const page = window.open("about:blank", "_blank"); // before waiting, or the browser blocks it
    const next = await act("pick", { album: album?.id ?? null });
    if (!next?.said?.picker) return page?.close();
    if (page) {
      page.opener = null;
      page.location.href = next.said.picker;
    } else onProblem("The browser blocked Google’s page. Use the link under “Waiting for your selection”.");
  };
  return (
    <section aria-label="Google account" className="rounded-xl border border-line bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto min-w-56 flex-1">
          <h3 className="font-display text-lg font-semibold">Choose photos from your Google account</h3>
          <p className="text-sm text-soft">
            {google.state === "connected" ? "Connected. You choose the photos on Google’s own page, and the studio only sees those." : google.state === "reconnect" ? "Google ended the connection. Connect again to select more photos." : google.configured ? "Ready to connect. You sign in on Google’s own page." : "Needs a free Google client of your own, once. Everything else here works without it."}
          </p>
        </div>
        {google.state === "connected" && <button type="button" className="btn btn-main" disabled={google.picking !== null || state.task !== null} onClick={() => void pick()}>Select photos{album && ` for ${album.name}`}</button>}
        {!google.configured && <button type="button" className="btn btn-main" aria-expanded={open} onClick={() => setOpen(!open)}>Connect Google Photos</button>}
        {google.configured && <a href={CONNECT} className={`btn ${google.state === "connected" ? "" : "btn-main"}`}>{google.state === "off" ? "Sign in with Google" : "Reconnect account"}</a>}
        {google.state !== "off" && <button type="button" className="btn" onClick={() => void act("disconnect")}>Disconnect Google Photos</button>}
        {google.state === "off" && google.configured && <button type="button" className="btn" onClick={() => void act("disconnect", { everything: true })}>Remove the client</button>}
      </div>
      {google.picking && (
        <div role="status" className="mt-3 flex flex-wrap items-center gap-3 rounded-tile bg-wash px-3 py-2 text-sm">
          <span className="mr-auto">Waiting for your selection. Choose photos in the Google Photos tab and press Done there. They are imported by themselves.</span>
          <a href={google.picking.url} target="_blank" rel="noreferrer" className={LINK}>Open Google’s page</a>
          <button type="button" className="btn" onClick={() => void act("cancel-pick")}>Stop waiting</button>
        </div>
      )}
      {open && !google.configured && (
        <form className="mt-4 grid gap-3 border-t border-line pt-4 text-sm" onSubmit={(event) => {
          event.preventDefault();
          void act("client", { id, secret }).then((next) => {
            if (!next) return;
            setSecret("");
            setOpen(false);
          });
        }}>
          <ol className="list-decimal space-y-1.5 pl-5 leading-relaxed">
            <li>Open the <a className={LINK} target="_blank" rel="noreferrer" href="https://console.cloud.google.com/projectcreate">Google Cloud console</a> and create a project, such as “My studio”. It costs nothing.</li>
            <li>Enable the <a className={LINK} target="_blank" rel="noreferrer" href="https://console.cloud.google.com/apis/library/photospicker.googleapis.com">Google Photos Picker API</a>. “Google Picker API” is something else.</li>
            <li>Under <a className={LINK} target="_blank" rel="noreferrer" href="https://console.cloud.google.com/auth/overview">Google Auth Platform</a>, choose “External”, and add your own address under Audience, Test users.</li>
            <li>Under <a className={LINK} target="_blank" rel="noreferrer" href="https://console.cloud.google.com/auth/clients">Clients</a>, create a client of the type “Web application”, with this authorized redirect URI: <code className="rounded-tile bg-wash px-1 break-all select-all">{callback}</code></li>
            <li>Copy its client ID and client secret into these fields.</li>
          </ol>
          <label className="font-semibold">Client ID<input className={`${FIELD} mt-1 font-normal`} autoComplete="off" spellCheck={false} value={id} onChange={({ target }) => setId(target.value)} /></label>
          <label className="font-semibold">Client secret<input type="password" className={`${FIELD} mt-1 font-normal`} autoComplete="off" value={secret} onChange={({ target }) => setSecret(target.value)} /></label>
          <p className="text-soft">Both stay in a file on this computer that only you can read. They are sent to Google and to nobody else. While the project is in testing, Google asks you to connect again every 7 days.</p>
          <button type="submit" className="btn btn-main w-fit" disabled={!id.trim() || !secret.trim()}>Save</button>
        </form>
      )}
    </section>
  );
}
