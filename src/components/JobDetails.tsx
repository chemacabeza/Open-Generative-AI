import type { JobStatus, JobView } from "@/lib/jobs";
import { findModel, MODE_LABEL } from "@/lib/models";

export const STATUS_LABEL: Record<JobStatus, string> = {
  submitting: "Sending",
  unconfirmed: "Submission unconfirmed",
  queued: "Queued",
  processing: "Processing",
  completed: "Completed",
  failed: "Failed",
  cancelled: "Canceled",
};

export const modelLabel = (job: JobView) => job.modelName ?? findModel(job.model)?.label ?? job.model;

export const imageAlt = (job: JobView) =>
  `${job.mode === "demo" ? "Demo artwork" : "AI-generated image"} for the prompt: ${job.prompt}`;

export function ModeBadge({ mode }: { mode: JobView["mode"] }) {
  return (
    <span
      className={`inline-block shrink-0 rounded-tile px-1.5 py-0.5 text-xs font-semibold ${
        mode === "demo" ? "bg-wash text-cobalt-deep" : mode === "local" ? "bg-cobalt text-card" : "bg-ink text-card"
      }`}
    >
      {MODE_LABEL[mode]}
    </span>
  );
}

const format = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" });

export function CreatedAt({ job }: { job: JobView }) {
  return (
    <time dateTime={new Date(job.createdAt).toISOString()} suppressHydrationWarning>
      {format.format(job.createdAt)}
    </time>
  );
}
