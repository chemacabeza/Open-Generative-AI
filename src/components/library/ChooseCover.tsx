/* eslint-disable @next/next/no-img-element -- local pictures need no optimizing */
import { useEffect, useRef, useState } from "react";
import { pictureUrl, smallUrl, type PreviewState } from "@/lib/previews";
import { CoverButton } from "./CoverButton";
import { namesOf, type Shown } from "./describe";
import { FIELD } from "./shared";
import type { PreviewAct } from "./usePreviews";

/** For a LoRA that nobody could be found for: the user says whom it shows, or chooses a picture. */
export function ChooseCover({ lora, previews, act, onClose }: { lora: Shown; previews: PreviewState; act: PreviewAct; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [looking, setLooking] = useState(false);
  const found = previews.matches[lora.sha256] !== undefined;
  const over = looking && previews.task === null;
  useEffect(() => dialog.current?.showModal(), []);
  const names = namesOf(previews.models);
  const people = previews.models.filter(({ id, cover }) => cover && names.get(id)!.toLowerCase().includes(query.trim().toLowerCase())).sort((a, b) => names.get(a.id)!.localeCompare(names.get(b.id)!));
  const choose = async (model: number | null) => {
    if (await act("link", { lora: lora.sha256, model })) dialog.current?.close();
    else setProblem("That couldn’t be saved. Try again.");
  };
  return (
    <dialog ref={dialog} aria-labelledby="choose-cover" className="m-auto h-[min(50rem,calc(100vh-2rem))] max-h-none w-[min(62rem,calc(100vw-2rem))] max-w-none flex-col overflow-hidden rounded-tile border border-edge bg-card text-ink backdrop:bg-shade/70 open:flex" onClose={(event) => { event.stopPropagation(); onClose(); }}>
      <div className="shrink-0 border-b border-line px-4 py-3 sm:px-6">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 id="choose-cover" className="font-display text-xl font-semibold break-words">Whom does {lora.label} show?</h2>
            <p className="mt-0.5 text-sm text-soft">It gets the pictures and the gallery of the person you choose. The LoRA file doesn’t change.</p>
          </div>
          <button type="button" className="btn shrink-0" onClick={() => dialog.current?.close()}>Close</button>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input type="search" autoFocus aria-label="Find a person" placeholder="Name" className={`${FIELD} max-w-64 flex-1 basis-40`} value={query} onChange={({ target }) => setQuery(target.value)} />
          <CoverButton sha256={lora.sha256} act={act} label={`Choose a picture from this computer for ${lora.label}`} onDone={(said) => (said ? setProblem(said) : dialog.current?.close())}>Use a picture from this computer…</CoverButton>
          <button type="button" className="btn" disabled={previews.task !== null || previews.problem !== null} title="Asks Civitai for exactly this file, by its checksum. The file stays on this computer." onClick={() => void act("find", { lora: lora.sha256 }).then((done) => (done ? setLooking(true) : setProblem("Civitai can’t be asked right now. Try again in a moment.")))}>{looking && previews.task ? "Looking on Civitai…" : "Find Civitai preview"}</button>
          {lora.kin && <button type="button" className="btn" onClick={() => void choose(null)}>It’s none of them</button>}
        </div>
        {over && <p role="status" className="mt-2 text-sm">{found ? "Found: its photographs from Civitai are here now." : "Civitai doesn’t know this file, or it isn’t a LoRA that can be shown here. Choose whom it shows, or a picture of your own."}</p>}
        {problem && <p role="alert" className="mt-2 text-sm font-medium text-clay">{problem}</p>}
      </div>
      <ul aria-label="People" className="grid min-h-0 flex-1 grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] content-start gap-3 overflow-y-auto p-4 sm:px-6">
        {people.map(({ id, cover }) => (
          <li key={id}>
            <button type="button" aria-pressed={lora.model?.id === id} className={`group block w-full overflow-hidden rounded-xl border text-left ${lora.model?.id === id ? "border-cobalt ring-2 ring-cobalt" : "border-line hover:border-cobalt"}`} onClick={() => void choose(id)}>
              <span className="block overflow-hidden"><img src={smallUrl(pictureUrl(id, cover!))} alt="" loading="lazy" decoding="async" className="aspect-[3/4] w-full bg-wash object-cover object-top transition duration-300 motion-safe:group-hover:scale-[1.04]" /></span>
              <span className="block px-3 py-2 font-medium">{names.get(id)}</span>
            </button>
          </li>
        ))}
      </ul>
    </dialog>
  );
}
