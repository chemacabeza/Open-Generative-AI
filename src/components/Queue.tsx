import { isPending, type JobView } from "@/lib/jobs";
import { SECTION_LABEL, sectionOf } from "@/lib/sections";
import { CreatedAt, ModeBadge, modelLabel, STATUS_LABEL } from "./JobDetails";

/** What is waiting or being made, in the order it was asked for, and what needs a decision. */
export function Queue({ jobs, onCancel, onRecheck }: { jobs: JobView[]; onCancel: (job: JobView) => void; onRecheck: (job: JobView) => void }) {
  const waiting = jobs.filter(({ status }) => isPending(status)).reverse();
  const unsure = jobs.filter(({ status }) => status === "unconfirmed");
  const row = (job: JobView) => {
    const [, step, steps] = /^Step (\d+) of (\d+)/.exec(job.message ?? "") ?? [];
    return (
      <li key={job.id} data-queued={job.id} className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-line py-4">
        <div className="min-w-0 flex-1 basis-72">
          <a href={`#/${sectionOf(job)}/${job.id}`} className="line-clamp-2 font-medium text-cobalt-deep underline-offset-4 hover:underline">{job.prompt || modelLabel(job)}</a>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 text-sm text-soft">
            <ModeBadge mode={job.mode} /> <span>{SECTION_LABEL[sectionOf(job)]}</span> <span>{modelLabel(job)}</span> <CreatedAt job={job} />
          </p>
        </div>
        <div className="w-56 text-sm">
          <p className="font-semibold">{STATUS_LABEL[job.status]}</p>
          {steps && <progress className="mt-1 h-2 w-full" value={Number(step)} max={Number(steps)} aria-label="Progress" />}
          {job.message && <p className="text-soft">{job.message}</p>}
        </div>
        {job.mode === "local" && (job.status === "queued" || job.status === "processing") && <button type="button" className="btn" onClick={() => onCancel(job)}>Cancel</button>}
        {job.canRecheck && <button type="button" className="btn" onClick={() => onRecheck(job)}>Check again (free)</button>}
      </li>
    );
  };
  return (
    <>
      <h2 className="font-display text-3xl font-semibold">Generation Queue</h2>
      <p className="mt-1 text-soft">Local work runs one at a time, so that it doesn’t run out of graphics memory. Cloud work runs side by side.</p>
      {waiting.length === 0 ? <p className="mt-6">Nothing is waiting or being made.</p> : <ul className="mt-4">{waiting.map(row)}</ul>}
      {unsure.length > 0 && (
        <section className="mt-8" aria-labelledby="unsure">
          <h3 id="unsure" className="font-display text-xl font-semibold">Not confirmed</h3>
          <p className="mt-1 text-soft">These may have been charged. The studio never sends them again by itself.</p>
          <ul>{unsure.map(row)}</ul>
        </section>
      )}
    </>
  );
}
