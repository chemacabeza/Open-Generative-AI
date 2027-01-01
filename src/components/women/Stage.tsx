/* eslint-disable @next/next/no-img-element -- the user's own pictures */
import { useState, type ReactNode } from "react";
import { isPending, type JobView } from "@/lib/jobs";
import { describeLook, type Woman } from "@/lib/women";
import { FullScreen } from "./FullScreen";
import { Portrait } from "./Portraits";

export const imageOf = (job: JobView) => `/api/jobs/${job.id}/image`;
const altOf = (woman: Pick<Woman, "name">, job: JobView) => `${woman.name}: ${describeLook(job.woman!.look)}`;

/** "Step 7 of 30." as a part of the whole. */
function progressOf({ status, message }: JobView): number | null {
  const [, step, steps] = /^Step (\d+) of (\d+)/.exec(message ?? "") ?? [];
  if (step) return Number(step) / Number(steps);
  return status === "processing" && /^Finishing/.test(message ?? "") ? 1 : null;
}

interface Props {
  woman: Pick<Woman, "id" | "name" | "cover">;
  job: JobView | null;
  jobs: readonly JobView[];
  total: number;
  onShow: (id: string) => void;
  onMore: () => void;
  onCancel: (job: JobView) => void;
  onRetry: (job: JobView) => void;
  onRecheck: (job: JobView) => void;
  /** The buttons below a finished picture. */
  actions: (fullScreen: () => void) => ReactNode;
  /** Something is being sent. */
  busy: boolean;
  /** The photograph whose look this one has, to compare them. */
  reference: { src: string; label: string; title?: string } | null;
  /** Only what was saved to her gallery, or everything. */
  gallery?: { on: boolean; saved: number; onToggle: () => void };
  /** Beside other things, instead of in the middle of the page. */
  compact?: boolean;
  /** What to do before there is a picture. */
  hint?: string;
  /** A button for that. */
  first?: ReactNode;
  /** The picture that stands for her. */
  chosen?: string | null;
}

/** The large picture, or what it is waiting for, with everything made of her below it. */
export function Stage({ woman, job, jobs, total, onShow, onMore, onCancel, onRetry, onRecheck, actions, busy, reference, compact, first, chosen, gallery, hint = "Press Generate Image. Everything is already set up." }: Props) {
  const [full, setFull] = useState(false);
  const [beside, setBeside] = useState(true);
  const compared = beside ? reference : null;
  const finished = jobs.filter(({ status }) => status === "completed");
  const at = job ? jobs.findIndex(({ id }) => id === job.id) : -1;
  const go = (step: number) => jobs[at + step] && onShow(jobs[at + step].id);
  const waiting = jobs.filter(({ status }) => isPending(status));
  const progress = job && progressOf(job);
  return (
    <section aria-label="Photograph" className="min-w-0">
      <div className={`grid ${compact ? "h-[min(47vh,38rem)] min-h-72 max-xl:h-[42vh]" : "h-[min(72vh,52rem)] min-h-96"} gap-2 ${compared ? "grid-cols-2" : "grid-cols-1"}`}>
      {compared && (
        <figure aria-label="Reference" className="relative min-h-0 min-w-0 overflow-hidden rounded-2xl border border-line bg-mat">
          <img src={compared.src} alt={compared.label} className="size-full object-contain" />
          <figcaption className="absolute inset-x-0 top-0 truncate bg-linear-to-b from-black/75 to-transparent px-4 pt-3 pb-8 text-sm text-white">{compared.title ?? "Reference"}: {compared.label}</figcaption>
        </figure>
      )}
      <div
        className="relative flex min-h-0 min-w-0 items-center justify-center overflow-hidden rounded-2xl border border-line bg-mat"
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") go(-1);
          else if (event.key === "ArrowRight") go(1);
        }}
      >
        {job?.status === "completed" ? (
          <button type="button" aria-label="Open full screen" className="size-full cursor-zoom-in" onClick={() => setFull(true)}>
            <img key={job.id} src={imageOf(job)} alt={altOf(woman, job)} width={job.width ?? undefined} height={job.height ?? undefined} className="size-full object-contain motion-safe:animate-[appear_.35s_ease-out]" />
          </button>
        ) : job ? (
          <>
            <Portrait woman={woman} className="absolute inset-0 size-full scale-110 opacity-25 blur-xl" />
            <div className="relative grid w-[min(24rem,88%)] justify-items-center gap-4 rounded-2xl bg-card/95 p-6 text-center">
              {isPending(job.status) ? (
                <>
                  <p className="font-display text-xl font-semibold">{job.status === "processing" ? `Photographing ${woman.name}` : "Waiting for its turn"}</p>
                  <progress className="h-2 w-full" aria-label="Progress" {...(progress !== null && { value: progress, max: 1 })} />
                  <p className="text-sm leading-relaxed text-soft">{job.message ?? (job.status === "processing" ? "Starting." : "It starts by itself.")}{waiting.length > 1 && ` ${waiting.length} photographs of her are on their way.`}</p>
                  {job.status !== "submitting" && <button type="button" className="btn rounded-xl" onClick={() => onCancel(job)}>Cancel</button>}
                </>
              ) : (
                <>
                  <p className="font-display text-xl font-semibold">{job.status === "cancelled" ? "Canceled" : "This photograph wasn’t made"}</p>
                  <p className="text-sm leading-relaxed">{job.message}</p>
                  <div className="flex gap-2">
                    {job.canRecheck && <button type="button" className="btn rounded-xl" onClick={() => onRecheck(job)}>Check again</button>}
                    <button type="button" className="btn rounded-xl" disabled={busy} onClick={() => onRetry(job)}>Try again</button>
                  </div>
                </>
              )}
            </div>
          </>
        ) : (
          <>
            <Portrait woman={woman} className="size-full" />
            <div className="absolute inset-x-0 bottom-0 bg-linear-to-t from-black/80 to-transparent px-6 pt-20 pb-6 text-center text-white">
              <p className="font-display text-3xl font-semibold">{woman.name}</p>
              <p className="mt-1 text-sm">{hint}</p>
              {first && <div className="mt-4 flex justify-center">{first}</div>}
            </div>
          </>
        )}
        {jobs.length > 1 && (
          <>
            <button type="button" aria-label="Previous photograph" disabled={at <= 0} className="btn absolute top-1/2 left-3 size-12 -translate-y-1/2 rounded-full p-0 text-2xl disabled:opacity-40" onClick={() => go(-1)}>‹</button>
            <button type="button" aria-label="Next photograph" disabled={at < 0 || at >= jobs.length - 1} className="btn absolute top-1/2 right-3 size-12 -translate-y-1/2 rounded-full p-0 text-2xl disabled:opacity-40" onClick={() => go(1)}>›</button>
          </>
        )}
      </div>
      </div>
      {reference && <button type="button" aria-pressed={beside} className="btn mt-3 rounded-xl px-2" onClick={() => setBeside(!beside)}>{reference.title ? (beside ? "Hide the original" : "Show the original beside it") : beside ? "Hide the reference" : "Show the reference beside it"}</button>}
      <p role="status" className="sr-only">{busy ? "Sending." : job ? (job.status === "completed" ? "The photograph is ready." : (job.message ?? "Waiting.")) : ""}</p>
      {actions(() => setFull(true))}
      {jobs.length > 0 && (
        <div className="mt-4">
          <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold">Photographs of {woman.name}{total > 0 && <span className="font-normal text-soft"> · {total}</span>}</h3>
          {gallery && (gallery.saved > 0 || gallery.on) && <button type="button" aria-pressed={gallery.on} className={`btn rounded-xl px-3 ${gallery.on ? "border-cobalt bg-wash text-cobalt-deep" : ""}`} onClick={gallery.onToggle}>♥ Her gallery · {gallery.saved}</button>}
          </div>
          <ul aria-label={`Photographs of ${woman.name}`} className="mt-2 flex gap-2 overflow-x-auto p-1 pb-3">
            {jobs.map((each) => (
              <li key={each.id} className="relative shrink-0">
                <button type="button" aria-label={each.status === "completed" ? `Show ${describeLook(each.woman!.look)}` : `Show the one that is ${isPending(each.status) ? "being made" : "not finished"}`} aria-current={each.id === job?.id} className={`block ${compact ? "h-18 w-13" : "h-28 w-20"} overflow-hidden rounded-xl border-2 bg-mat transition ${each.id === job?.id ? "border-cobalt" : "border-transparent hover:border-edge"}`} onClick={() => onShow(each.id)}>
                  {each.status === "completed" ? <img src={imageOf(each)} alt="" loading="lazy" decoding="async" className="size-full object-cover object-top" /> : <span className={`flex size-full items-center justify-center text-2xl text-soft ${isPending(each.status) ? "motif motif-working" : ""}`}>{isPending(each.status) ? "" : "×"}</span>}
                </button>
                {each.saved && <span title="In her gallery" className="pointer-events-none absolute top-1 right-1 rounded-full bg-black/60 px-1.5 text-xs text-white">♥</span>}
                {each.id === chosen && <span title="Her profile picture" className="pointer-events-none absolute inset-x-1 bottom-1 rounded-lg bg-cobalt/90 py-0.5 text-center text-[0.65rem] font-semibold text-on-cobalt">Profile</span>}
              </li>
            ))}
            {jobs.length < total && <li className="flex shrink-0 items-center"><button type="button" className="btn rounded-xl" onClick={onMore}>Show more</button></li>}
          </ul>
        </div>
      )}
      {full && job?.status === "completed" && <FullScreen title={`Photographs of ${woman.name}`} pictures={finished.map((each) => ({ id: each.id, src: imageOf(each), alt: altOf(woman, each), download: `${imageOf(each)}?download` }))} start={job.id} onShow={onShow} onClose={() => setFull(false)} />}
    </section>
  );
}
