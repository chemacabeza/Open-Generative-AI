import { useEffect, useState } from "react";
import type { Dataset, TrainingImage, TrainingState } from "@/lib/training";
import { FIELD, fileSize, plural } from "../library/shared";
import { minutes, picture, Shot, type Act } from "./shared";

/** The one screen on which everything is reviewed and approved. Nothing trains before that. */
export function Datasets({ state, act, onTrained, opened, onOpen }: { state: TrainingState; act: Act; onTrained: () => void; opened: string | null; onOpen: (id: string | null) => void }) {
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const { datasets } = state;
  const picked = datasets.filter(({ id }) => chosen.has(id));
  const ids = (list: Dataset[]) => ({ datasets: list.map(({ id }) => id) });
  const unprepared = datasets.filter(({ summary }) => !summary);
  const uncaptioned = datasets.filter(({ summary, captions }) => summary && captions < summary.usable);
  const ready = (each: Dataset) => each.summary !== null && each.summary.usable > 0 && each.captions >= each.summary.usable;
  const approved = datasets.filter(({ approved }) => approved);
  const total = (list: Dataset[]) => list.reduce((sum, { plan }) => sum + (plan?.minutes ?? 0), 0);
  const open = datasets.find(({ id }) => id === opened);
  if (open) return <Detail key={open.id} dataset={open} state={state} act={act} onClose={() => onOpen(null)} />;
  if (datasets.length === 0) return <p>No datasets yet. Start with <strong>Civitai Import</strong> or <strong>Local Images</strong>.</p>;
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" onClick={() => void act("prepare", ids(unprepared.length > 0 ? unprepared : datasets))}>{unprepared.length > 0 ? `Prepare all datasets (${unprepared.length})` : "Prepare all datasets again"}</button>
        <button type="button" className="btn" disabled={uncaptioned.length === 0} onClick={() => void act("describe", ids(uncaptioned))}>Generate captions{uncaptioned.length > 0 && ` (${uncaptioned.length})`}</button>
        <button type="button" className="btn" disabled={picked.filter(ready).length === 0} onClick={() => void act("approve", { ...ids(picked.filter(ready)), approved: true })}>Approve selected</button>
        <button type="button" className="btn" disabled={picked.filter(({ approved }) => approved).length === 0} onClick={async () => (await act("train", ids(picked.filter(({ approved }) => approved)))) && onTrained()}>Train selected LoRAs</button>
        <button type="button" className="btn btn-main" disabled={approved.length === 0} onClick={async () => (await act("train", ids(approved))) && onTrained()}>Train all approved LoRAs{approved.length > 0 && ` (${approved.length}, ${minutes(total(approved))})`}</button>
      </div>
      <p className="mt-2 text-sm text-soft">{plural(datasets.length, "dataset")}, {approved.length} approved. They train one after the other, and a failure doesn’t stop the rest. All of them would take {minutes(total(datasets))}.</p>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[56rem] text-left text-sm">
          <thead className="text-soft">
            <tr className="border-b border-line">
              <th className="py-2 pr-2"><input type="checkbox" className="size-4 accent-cobalt" aria-label="Select all datasets" checked={picked.length === datasets.length} onChange={({ target }) => setChosen(new Set(target.checked ? datasets.map(({ id }) => id) : []))} /></th>
              {["Name", "Pictures", "Quality", "Base model", "Settings", "Time", "Storage", "Status", ""].map((name) => <th key={name} className="py-2 pr-4 font-semibold">{name}</th>)}
            </tr>
          </thead>
          <tbody>
            {datasets.map((each) => (
              <tr key={each.id} className="border-b border-line align-top" data-dataset={each.id}>
                <td className="py-3 pr-2"><input type="checkbox" className="size-4 accent-cobalt" aria-label={`Select ${each.id}`} checked={chosen.has(each.id)} onChange={({ target }) => setChosen((now) => {
                  const next = new Set(now);
                  if (target.checked) next.add(each.id);
                  else next.delete(each.id);
                  return next;
                })} /></td>
                <td className="py-3 pr-4 font-medium">{each.id}<span className="block text-xs font-normal text-soft">{each.trigger} {each.subject}</span></td>
                <td className="py-3 pr-4">{each.summary ? `${each.summary.usable} of ${each.summary.found}` : each.images}</td>
                <td className="py-3 pr-4">{each.summary ? `${each.summary.quality} of 100` : "–"}{each.summary && each.summary.warnings.length > 0 && <span className="block max-w-56 text-xs text-clay">{each.summary.warnings[0]}{each.summary.warnings.length > 1 && ` And ${each.summary.warnings.length - 1} more.`}</span>}</td>
                <td className="py-3 pr-4">SDXL 1.0</td>
                <td className="py-3 pr-4">{each.config.resolution} px, rank {each.config.rank}{each.plan && `, ${each.plan.steps} steps`}</td>
                <td className="py-3 pr-4">{each.plan ? minutes(each.plan.minutes) : "–"}</td>
                <td className="py-3 pr-4">{each.plan ? fileSize(each.plan.megabytes * 1e6) : "–"}</td>
                <td className="py-3 pr-4 font-medium">{each.approved ? "Approved" : !each.summary ? "Not prepared" : !ready(each) ? "Needs captions" : "Needs your review"}</td>
                <td className="py-3"><button type="button" className="btn" onClick={() => onOpen(each.id)}>Preview dataset</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Detail({ dataset, state, act, onClose }: { dataset: Dataset; state: TrainingState; act: Act; onClose: () => void }) {
  const { id, summary, source } = dataset;
  const [images, setImages] = useState<TrainingImage[]>([]);
  const [trigger, setTrigger] = useState(dataset.trigger);
  const [subject, setSubject] = useState(dataset.subject);
  // Read again whenever the server has changed something about this dataset.
  const version = `${dataset.images}:${dataset.captions}:${dataset.approved}:${dataset.trigger}:${JSON.stringify(summary)}:${state.task === null}`;
  useEffect(() => {
    let current = true;
    void fetch(`/api/training/images?dataset=${id}`, { cache: "no-store" }).then((response) => (response.ok ? response.json() : [])).then((found: TrainingImage[]) => current && setImages(found), () => undefined);
    return () => void (current = false);
  }, [id, version]);
  const busy = state.task !== null;
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn" onClick={onClose}>Back to all datasets</button>
        <h3 className="mr-auto font-display text-xl font-semibold">{id}</h3>
        <button type="button" className="btn" disabled={busy} onClick={() => void act("prepare", { datasets: [id] })}>{summary ? "Prepare again" : "Prepare"}</button>
        <button type="button" className="btn" disabled={busy || !summary} onClick={() => void act("describe", { datasets: [id] })}>Generate captions</button>
        <button type="button" className="btn btn-main" disabled={!dataset.approved && (!summary || dataset.captions < summary.usable || summary.usable === 0)} onClick={() => void act("approve", { datasets: [id], approved: !dataset.approved })}>{dataset.approved ? "Withdraw approval" : "Approve for training"}</button>
      </div>
      <form className="mt-4 flex flex-wrap items-end gap-3" onSubmit={(event) => {
        event.preventDefault();
        void act("update", { dataset: id, trigger, subject });
      }}>
        <label className="text-sm font-semibold">Trigger word<input className={`${FIELD} mt-1 font-normal`} value={trigger} onChange={({ target }) => setTrigger(target.value)} /></label>
        <label className="text-sm font-semibold">What it shows<input className={`${FIELD} mt-1 font-normal`} value={subject} onChange={({ target }) => setSubject(target.value)} /></label>
        <button type="submit" className="btn" disabled={trigger === dataset.trigger && subject === dataset.subject}>Save words</button>
        {source.kind === "civitai" && <p className="basis-full text-sm text-soft">From {source.url}, posted by {source.creator}. {source.words.length > 0 && `Published trigger words: ${source.words.join(", ")}.`}</p>}
        <p className="basis-full text-sm break-all text-soft">{dataset.folder}</p>
      </form>
      {summary && (
        <div className="mt-4 rounded-tile border border-line bg-card p-4">
          <p><strong>{summary.usable} of {summary.found} pictures are used.</strong> Quality {summary.quality} of 100. {Object.entries(summary.framing).filter(([, count]) => count > 0).map(([name, count]) => `${count} ${name}`).join(", ")}.{summary.likeness !== null && ` The faces match each other at ${summary.likeness.toFixed(2)}, where 0.36 counts as the same person.`}</p>
          {summary.warnings.length > 0 && <ul className="mt-2 list-disc pl-5 text-clay">{summary.warnings.map((each) => <li key={each}>{each}</li>)}</ul>}
          <a className="mt-2 inline-block font-medium text-cobalt underline underline-offset-4" href={picture(id, "contact-sheet.jpg")} target="_blank" rel="noreferrer">Open the contact sheet</a>
        </div>
      )}
      <ul aria-label="Pictures" className="mt-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {images.map((image) => (
          <li key={image.file} className={`rounded-tile border bg-card p-3 ${image.use ? "border-line" : "border-clay"}`}>
            <Shot src={picture(id, image.processed ? `processed/${image.processed}` : `original/${image.file}`)} alt={image.caption ?? image.file} className={`h-56 w-full ${image.use ? "" : "opacity-50"}`} />
            <label className="mt-2 flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" className="size-4 accent-cobalt" checked={image.use} disabled={busy || !summary} onChange={async ({ target: { checked } }) => {
                setImages((now) => now.map((each) => (each.file === image.file ? { ...each, use: checked } : each)));
                if (await act("update", { dataset: id, picture: image.file, use: checked })) await act("prepare", { datasets: [id] });
              }} />
              Use this picture
            </label>
            {summary && <p className="text-sm text-soft">{image.width} × {image.height}, {image.framing ?? "not read"}, score {image.score}</p>}
            {[...image.problems, ...image.notes].map((each) => <p key={each} className="text-sm text-clay">{each}</p>)}
            {image.processed && image.use && (
              <textarea key={`${image.processed}:${image.caption}`} aria-label={`Caption of ${image.processed}`} rows={3} maxLength={600} className={`${FIELD} mt-2 block py-2 text-sm`} placeholder="No caption yet" defaultValue={image.caption ?? ""} onBlur={({ target }) => {
                if (target.value.trim() !== (image.caption ?? "")) void act("update", { dataset: id, processed: image.processed, caption: target.value });
              }} />
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
