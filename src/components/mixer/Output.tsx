/* eslint-disable @next/next/no-img-element -- the user's own pictures */
import { useEffect, useRef, useState } from "react";
import { faceWarning, isPending, needsReview, problemTitle, type JobView } from "@/lib/jobs";
import { FullScreen } from "../women/FullScreen";
import { imageOf } from "../women/Stage";

const stepsOf = ({ message }: JobView): [number, number] | null => {
  const [, step, steps] = /^Step (\d+) of (\d+)/.exec(message ?? "") ?? [];
  return step ? [Number(step), Number(steps)] : null;
};

/** About how many seconds are left, once the steps have shown how fast they are. */
function useTimeLeft(job: JobView | null): number | null {
  const first = useRef<{ id: string; step: number; at: number } | null>(null);
  const [left, setLeft] = useState<number | null>(null);
  const message = job?.message;
  useEffect(() => {
    const steps = job && job.status === "processing" ? stepsOf(job) : null;
    if (!job || !steps) {
      if (!job || !isPending(job.status)) first.current = null;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- it follows the clock
      setLeft(null);
      return;
    }
    const now = performance.now();
    if (first.current?.id !== job.id) first.current = { id: job.id, step: steps[0], at: now };
    const done = steps[0] - first.current.step;
    setLeft(done >= 3 ? ((now - first.current.at) / done) * (steps[1] - steps[0]) / 1000 : null);
  }, [job, message]);
  return left;
}
const about = (seconds: number) => (seconds < 8 ? "a few seconds left" : seconds < 90 ? `about ${Math.ceil(seconds / 5) * 5} seconds left` : `about ${Math.ceil(seconds / 60)} minutes left`);

interface Props {
  job: JobView | null;
  jobs: readonly JobView[];
  busy: boolean;
  /** What the next picture uses. */
  model: string | null;
  names: string;
  /** Whether file names and the like are shown. */
  technical: boolean;
  onShow: (id: string) => void;
  onCancel: (job: JobView) => void;
  onAgain: (job: JobView) => void;
  onAccept: (job: JobView) => void;
  onEdit: (job: JobView) => void;
  onSave: (job: JobView) => void;
  onReuse: (job: JobView) => void;
  onDelete: (job: JobView) => void;
}

/** The picture, or what it is waiting for. */
export function Output({ job, jobs, busy, model, names, technical, onShow, onCancel, onAgain, onAccept, onEdit, onSave, onReuse, onDelete }: Props) {
  const [full, setFull] = useState(false);
  const left = useTimeLeft(job);
  const steps = job && stepsOf(job);
  const used = job?.settings?.loras ?? [];
  const ready = job?.status === "completed";
  const warning = job && faceWarning(job);
  const button = "btn rounded-xl px-2";
  const title = (each: JobView) => each.settings?.people?.map(({ name }) => name).join(" and ") || each.prompt.slice(0, 80);
  return (
    <section aria-label="Generated image" className="grid min-w-0 content-start gap-3 rounded-2xl border border-line bg-card p-3">
      <div className="relative flex aspect-[4/3] items-center justify-center overflow-hidden rounded-xl bg-mat">
        {ready ? (
          <button type="button" aria-label="Open full screen" className="size-full cursor-zoom-in" onClick={() => setFull(true)}><img key={job.id} src={imageOf(job)} alt={title(job)} className="size-full object-contain" /></button>
        ) : job ? (
          <div className="grid w-[88%] justify-items-center gap-3 text-center">
            {isPending(job.status) ? (
              <>
                <p className="font-display text-lg font-semibold">{job.status === "processing" ? "Making your photograph" : "Waiting for its turn"}</p>
                <progress className="h-2 w-full" aria-label="Progress" {...(steps && { value: steps[0], max: steps[1] })} />
                <p className="text-sm leading-relaxed text-soft">{job.message ?? "It starts by itself."}{left !== null && ` ${about(left).replace(/^a/, "A")}.`}</p>
                {job.status !== "submitting" && <button type="button" className={button} onClick={() => onCancel(job)}>Cancel</button>}
              </>
            ) : (
              <>
                <p className="font-display text-lg font-semibold">{job.status === "cancelled" ? "Canceled" : (problemTitle(job) ?? "This photograph wasn’t made")}</p>
                <p className="text-sm leading-relaxed">{job.message}</p>
              </>
            )}
          </div>
        ) : <p className="px-6 text-center text-sm leading-relaxed text-soft">Your photograph appears here. Select somebody, then press Generate Image.</p>}
      </div>
      {warning && job && (needsReview(job) ? (
        <div role="group" aria-label="Check this photograph" className="rounded-xl border border-clay bg-clay-wash p-3">
          <p className="text-sm leading-relaxed">{warning} Keep it, or press Generate Again for another one.</p>
          <button type="button" className={`${button} mt-2`} onClick={() => onAccept(job)}>Keep this photograph</button>
        </div>
      ) : <p className="text-sm text-soft">{warning}</p>)}
      <p role="status" className="sr-only">{busy ? "Sending." : ready ? (warning ?? "The photograph is ready.") : (job?.message ?? "")}</p>
      {ready && job.completedAt && !technical && <p className="text-sm text-soft">Made in {Math.round((job.completedAt - job.createdAt) / 1000)} seconds on this computer.</p>}
      {technical && <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
        <dt className="text-soft">Model</dt><dd className="truncate">{job ? job.modelName : (model ?? "Automatic")}</dd>
        <dt className="text-soft">LoRAs</dt><dd>{job ? used.map(({ name, strength }) => `${name} ${strength.toFixed(2)}`).join(", ") || "None" : names || "None yet"}</dd>
        {job && <><dt className="text-soft">Way</dt><dd>{job.settings?.people ? "High Quality" : "Fast"}{ready && job.completedAt && `, ${Math.round((job.completedAt - job.createdAt) / 1000)} seconds`}</dd></>}
      </dl>}
      {job && !isPending(job.status) && (
        <div className="grid grid-cols-2 gap-2">
          {ready && <a className={button} href={`${imageOf(job)}?download`} download>Download Image</a>}
          <button type="button" className={button} disabled={busy} onClick={() => onAgain(job)}>Generate Again</button>
          {ready && <button type="button" className={button} onClick={() => onEdit(job)}>Edit Image</button>}
          <button type="button" className={button} onClick={() => onReuse(job)}>Reuse Settings</button>
          {ready && <button type="button" className={button} onClick={() => onSave(job)}>Save Combination</button>}
          <button type="button" className="btn btn-risk rounded-xl px-2" onClick={() => onDelete(job)}>Delete</button>
        </div>
      )}
      {jobs.length > 1 && (
        <ul aria-label="Photographs from the mixer" className="flex gap-2 overflow-x-auto p-1">
          {jobs.slice(0, 30).map((each) => (
            <li key={each.id} className="shrink-0">
              <button type="button" aria-label={`Show ${title(each)}`} aria-current={each.id === job?.id} className={`block size-16 overflow-hidden rounded-lg border-2 ${each.id === job?.id ? "border-cobalt" : "border-line"}`} onClick={() => onShow(each.id)}>
                {each.status === "completed" ? <img src={imageOf(each)} alt="" loading="lazy" className="size-full object-cover" /> : <span className="flex size-full items-center justify-center text-soft">{isPending(each.status) ? "…" : "–"}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {full && ready && <FullScreen title="Photographs from the mixer" start={job.id} onShow={onShow} onClose={() => setFull(false)} pictures={jobs.filter(({ status }) => status === "completed").map((each) => ({ id: each.id, src: imageOf(each), alt: title(each), download: `${imageOf(each)}?download` }))} />}
    </section>
  );
}
