import { inMixer, isPending, needsReview, type JobView } from "@/lib/jobs";
import { Thumbnail } from "./Result";
import { CreatedAt, ModeBadge, modelLabel, STATUS_LABEL } from "./JobDetails";

interface Props {
  jobs: JobView[];
  total: number;
  selectedId: string | null;
  onOpen: (job: JobView) => void;
  onShowMore: () => void;
  /** Opens the LoRAs and settings of a picture in the LoRA Mixer. */
  onMixer?: ((job: JobView) => void) | null;
  title?: string;
  empty?: string;
}

export function History({ jobs, total, selectedId, onOpen, onShowMore, onMixer, title = "Recent images", empty = "Images you make are kept here, on this computer." }: Props) {
  return (
    <section aria-labelledby="history" className="mt-10">
      <h2 id="history" className="font-display text-2xl font-semibold">
        {title}
      </h2>
      {jobs.length === 0 ? (
        <p className="mt-2 text-soft">{empty}</p>
      ) : (
        <ul className="mt-4 grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6">
          {jobs.map((job) => (
            <li key={job.id} data-job={job.id} data-status={job.status} className="min-w-0">
              <button
                type="button"
                aria-current={job.id === selectedId}
                className="group block w-full rounded-tile text-left"
                onClick={() => onOpen(job)}
              >
                <span className="relative flex aspect-square items-center justify-center overflow-hidden rounded-tile border border-line bg-mat group-hover:border-cobalt group-aria-[current=true]:outline-2 group-aria-[current=true]:outline-offset-2 group-aria-[current=true]:outline-cobalt">
                  {job.status === "completed" ? (
                    <Thumbnail job={job} />
                  ) : isPending(job.status) ? (
                    <span aria-hidden className="motif motif-working absolute inset-0" />
                  ) : (
                    <span className="text-sm text-soft">{job.media === "image" ? "No image" : "No file"}</span>
                  )}
                </span>
                <span className="mt-2 line-clamp-2 text-sm leading-snug font-medium break-words">{job.prompt || modelLabel(job)}</span>
                <span className="mt-1 block text-xs leading-relaxed text-soft">
                  {modelLabel(job)}{job.aspectRatio && `, ${job.aspectRatio}`}
                  <br />
                  <CreatedAt job={job} />
                </span>
                <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                  <ModeBadge mode={job.mode} />
                  <span className={job.status === "failed" || job.status === "unconfirmed" || needsReview(job) ? "font-semibold text-clay" : "text-soft"}>
                    {needsReview(job) ? "Needs a look" : STATUS_LABEL[job.status]}
                  </span>
                </span>
              </button>
              {onMixer && inMixer(job) && <button type="button" className="mt-1 min-h-8 text-xs font-medium text-cobalt underline underline-offset-4" onClick={() => onMixer(job)}>Open in LoRA Mixer</button>}
            </li>
          ))}
        </ul>
      )}
      {total > jobs.length && (
        <button type="button" className="btn mt-6" onClick={onShowMore}>
          Show older {title === "Recent images" ? "images" : "entries"}
        </button>
      )}
    </section>
  );
}
