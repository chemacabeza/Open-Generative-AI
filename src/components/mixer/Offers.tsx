/* eslint-disable @next/next/no-img-element -- small pictures from this studio */
import { useState } from "react";
import { SLOTS, type Slot } from "@/lib/mixer";
import { offerPicture, OFFER_FOLDERS, type OffersView, type OfferView } from "@/lib/offers";
import { FIELD, fileSize, plural, timeLeft } from "../library/shared";
import { Dialog } from "../photos/dialogs";
import { FullScreen } from "../women/FullScreen";

interface Props {
  view: OffersView;
  active: boolean;
  working: boolean;
  start: Slot | null;
  problem: string | null;
  onApprove: (ids: string[], total: number) => Promise<boolean>;
  onControl: (action: "pause" | "resume") => Promise<boolean>;
  onClose: () => void;
}
const STATUS = { queued: "Waiting", downloading: "Downloading", verifying: "Checking the file", paused: "Paused", failed: "Stopped", done: "Installed" } as const;
const sum = (all: readonly { size: number }[]) => all.reduce((total, { size }) => total + size, 0);

/** Every proposed LoRA on one screen, with one approval for all of them. */
export function Offers({ view, active, working, start, problem, onApprove, onControl, onClose }: Props) {
  const [slot, setSlot] = useState<Slot | null>(start);
  const [query, setQuery] = useState("");
  const [without, setWithout] = useState<ReadonlySet<string>>(new Set());
  const [full, setFull] = useState<{ offer: OfferView; at: number } | null>(null);
  const { items, key, writable, folder, free } = view;
  const open = items.filter(({ state }) => state === "open");
  const chosen = open.filter(({ id }) => !without.has(id));
  const total = sum(chosen);
  const under = items.filter(({ state }) => state === "started");
  const waiting = items.filter(({ state }) => state === "approved");
  const installed = items.filter(({ state }) => state === "installed");
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = items.filter((each) => (slot === null || each.slot === slot) && words.every((word) => [each.title, each.name, each.use, each.author, ...each.words].join(" ").toLowerCase().includes(word)));
  const keyed = chosen.filter(({ source }) => source === "Civitai").length;
  const speed = under.reduce((all, { download }) => all + (download?.speed ?? 0), 0);
  const received = under.reduce((all, { download }) => all + (download?.received ?? 0), 0);
  const failed = under.filter(({ download }) => download?.status === "failed").length;
  const stopped = under.filter(({ download }) => download?.status === "paused" || download?.status === "failed").length;
  const toggle = (id: string) => setWithout((now) => { const next = new Set(now); if (!next.delete(id)) next.add(id); return next; });

  return (
    <Dialog wide="full" title="More LoRAs" onClose={onClose}>
      {(close) => (
        <div className="mt-2 grid gap-4">
          <p className="max-w-[75ch] text-soft">{plural(items.length, "LoRA")} for clothing, photography style, background, lighting and extras. All are made for SDXL 1.0, so they fit RealVisXL, Juggernaut XL and your other SDXL models. Nothing is downloaded before you approve it.</p>
          {key !== "ready" && (keyed > 0 || waiting.length > 0) && (
            <div className="rounded-xl border border-line bg-wash p-4 text-sm leading-relaxed">
              <p className="font-semibold">{key === "missing" ? "Civitai needs your API key" : "Civitai no longer accepts the saved API key"}</p>
              <p>{plural(keyed + waiting.length, "file")} from Civitai can only start with it. You can approve everything now: those files wait and then start by themselves, without asking again.</p>
              <p className="mt-1">Create a key on civitai.com, in your account settings. Write it after <code>CIVITAI_API_KEY=</code> in <code className="break-all">Docker/config/keys.env</code> on your shared drive, then restart the studio.</p>
            </div>
          )}
          {(under.length > 0 || waiting.length > 0) && (
            <section aria-label="Overall progress" className="rounded-xl border border-line bg-card p-4">
              <div className="flex flex-wrap items-center gap-2">
                <p role="status" className="mr-auto font-semibold">{installed.length} of {installed.length + under.length + waiting.length} installed{failed > 0 && `, ${failed} stopped`}{waiting.length > 0 && `, ${waiting.length} waiting for the Civitai key`}</p>
                {active && <button type="button" className="btn min-h-9 rounded-lg px-3 text-sm" disabled={working} onClick={() => void onControl("pause")}>Pause all</button>}
                {stopped > 0 && <button type="button" className="btn min-h-9 rounded-lg px-3 text-sm" disabled={working} onClick={() => void onControl("resume")}>Resume all</button>}
              </div>
              {under.length > 0 && <>
                <progress aria-label="Overall progress" className="mt-2 block h-3 w-full accent-cobalt" value={received} max={sum(under)} />
                <p className="mt-1 text-sm text-soft">{fileSize(received)} of {fileSize(sum(under))}{speed > 0 && `, ${fileSize(speed)} per second, ${timeLeft(sum(under) - received, speed)}`}</p>
              </>}
            </section>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label="Categories" className="flex flex-wrap gap-1.5">
              {([null, ...Object.keys(SLOTS)] as (Slot | null)[]).filter((each) => each === null || items.some((one) => one.slot === each)).map((each) => (
                <button key={each ?? "all"} type="button" aria-pressed={slot === each} className={`btn min-h-9 rounded-full px-3 text-sm ${slot === each ? "border-cobalt bg-wash text-cobalt-deep" : ""}`} onClick={() => setSlot(each)}>
                  {each ? SLOTS[each] : "All"} <span className="ml-1 text-soft tabular-nums">{items.filter((one) => each === null || one.slot === each).length}</span>
                </button>
              ))}
            </div>
            <input type="search" aria-label="Search the proposed LoRAs" placeholder="Search" className={`${FIELD} min-w-48 flex-1 rounded-xl`} value={query} onChange={({ target }) => setQuery(target.value)} />
          </div>
          {shown.length === 0 && <p className="rounded-xl bg-wash p-4">No proposed LoRA matches that.</p>}
          {(Object.keys(SLOTS) as Slot[]).map((each) => {
            const all = shown.filter((one) => one.slot === each);
            return all.length > 0 && (
              <section key={each} aria-label={SLOTS[each]}>
                <h3 className="mb-2 flex flex-wrap items-baseline gap-x-3 font-display text-lg font-semibold">{SLOTS[each]}<span className="font-sans text-sm font-normal text-soft">{plural(all.length, "LoRA")}, {fileSize(sum(all))}, saved in {OFFER_FOLDERS[each]}</span></h3>
                <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {all.map((offer) => <Card key={offer.id} offer={offer} on={!without.has(offer.id)} onToggle={() => toggle(offer.id)} onLook={(at) => setFull({ offer, at })} />)}
                </ul>
              </section>
            );
          })}
          <p className="text-sm text-soft">The pictures were published with the LoRAs. The strengths are starting points from their pages or the studio’s usual ones, until each LoRA has been tested here.</p>
          {full && <FullScreen title={full.offer.title} start={String(full.at)} onClose={() => setFull(null)} pictures={Array.from({ length: full.offer.pictures }, (_, at) => ({ id: String(at), src: offerPicture(full.offer.id, at), alt: `Example of ${full.offer.title}` }))} />}
          <div className="sticky -bottom-5 z-20 -mx-5 -mb-5 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line bg-card px-5 py-3 sm:-bottom-6 sm:-mx-6 sm:-mb-6 sm:px-6">
            <div className="mr-auto min-w-0 text-sm">
              {problem ? <p role="alert" className="font-medium text-clay">{problem}</p> : (
                <p role="status">{open.length === 0 ? <span className="font-semibold">Everything here is approved.</span> : <><span className="font-semibold">{plural(chosen.length, "LoRA")}, {fileSize(total)}</span> <span className="text-soft">to download. {writable && `${fileSize(free)} free.`}</span></>}</p>
              )}
              <p className="break-all text-soft">{writable ? `Into ${folder}` : `This copy of the studio can only read ${folder}. Approve the list in your main studio.`}</p>
            </div>
            <button type="button" className="btn rounded-xl" onClick={close}>Close</button>
            {open.length > 0 && (
              <button type="button" className="btn btn-main rounded-xl px-5" disabled={working || !writable || chosen.length === 0 || total > free} onClick={() => void onApprove(chosen.map(({ id }) => id), total)}>
                {chosen.length === open.length ? "Approve and install all compatible LoRAs" : `Approve and install ${plural(chosen.length, "LoRA")}`}
              </button>
            )}
          </div>
        </div>
      )}
    </Dialog>
  );
}

function Card({ offer, on, onToggle, onLook }: { offer: OfferView; on: boolean; onToggle: () => void; onLook: (at: number) => void }) {
  const { title, state, download } = offer;
  const rest = Math.min(offer.pictures, 4) - 1;
  return (
    <li aria-label={title} className={`flex flex-col overflow-hidden rounded-xl border bg-card ${state === "open" && on ? "border-cobalt" : "border-line"}`}>
      <button type="button" aria-label={`Example pictures of ${title}`} className="relative block w-full bg-wash" onClick={() => onLook(0)}>
        <img src={offerPicture(offer.id, 0)} alt="" loading="lazy" decoding="async" className={`aspect-[4/3] w-full object-cover object-top ${state === "open" && !on ? "opacity-50" : ""}`} />
        {state === "installed" && <span className="absolute top-2 left-2 rounded-tile bg-cobalt px-2 py-0.5 text-sm font-semibold text-on-cobalt">Installed</span>}
      </button>
      {rest > 0 && <div className="grid grid-cols-3 gap-px bg-line pt-px">{Array.from({ length: rest }, (_, at) => <button key={at} type="button" aria-label={`Example picture ${at + 2} of ${title}`} className="block bg-wash" onClick={() => onLook(at + 1)}><img src={offerPicture(offer.id, at + 1)} alt="" loading="lazy" decoding="async" className="aspect-[4/3] w-full object-cover object-top" /></button>)}</div>}
      <div className="grid flex-1 content-start gap-2 p-3 text-sm">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1"><p className="text-base leading-snug font-semibold">{title}</p><p className="text-soft">{offer.use}</p></div>
          {state === "open" && <label className="flex min-h-9 shrink-0 cursor-pointer items-center gap-1.5"><input type="checkbox" className="size-5 accent-cobalt" checked={on} onChange={onToggle} aria-label={`Install ${title}`} />Install</label>}
        </div>
        {offer.note && <p className="text-clay">{offer.note}</p>}
        {state === "approved" && <p className="font-medium">Approved. Waits for the Civitai key.</p>}
        {download && <div><progress aria-label={`Progress of ${title}`} className="block h-2 w-full accent-cobalt" value={download.received} max={download.size} /><p className="mt-1">{STATUS[download.status]}, {Math.floor((100 * download.received) / download.size)}%</p>{download.message && <p className="text-clay">{download.message}</p>}</div>}
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 [&_dt]:text-soft">
          <dt>Works with</dt><dd>{offer.base}</dd>
          <dt>Size</dt><dd>{fileSize(offer.size)}</dd>
          <dt>Strength</dt><dd>{offer.strength.toFixed(2)}</dd>
          <dt>Trigger</dt><dd className="break-words">{offer.words.join(", ") || "None needed"}</dd>
          <dt>License</dt><dd>{offer.license}</dd>
          <dt>Source</dt><dd className="min-w-0 break-words"><a href={offer.url} target="_blank" rel="noreferrer" className="text-cobalt underline underline-offset-4">{offer.name}</a> by {offer.author}, {offer.source}</dd>
          <dt>SHA-256</dt><dd className="truncate font-mono text-xs leading-5" title={offer.sha256}>{offer.sha256}</dd>
        </dl>
      </div>
    </li>
  );
}
