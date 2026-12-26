/* eslint-disable @next/next/no-img-element -- local files, shown at full quality */
import type { ReactNode } from "react";
import { isPending, type JobView } from "@/lib/jobs";
import { CreatedAt, imageAlt, ModeBadge, modelLabel, STATUS_LABEL } from "./JobDetails";

interface Props {
  job: JobView | null;
  busy: "sending" | "recovering" | null;
  copied: boolean;
  onCopy: (job: JobView) => void;
  onReuse: (job: JobView) => void;
  onDelete: (job: JobView) => void;
  onRecheck: (job: JobView) => void;
}

const PENDING_TEXT = {
  submitting: "Sending your request.",
  queued: "Waiting for a turn to start.",
  processing: "Your image is being made.",
};

export function Preview({ job, busy, copied, onCopy, onReuse, onDelete, onRecheck }: Props) {
  const imageUrl = job && `/api/jobs/${job.id}/image`;
  return (
    <section aria-label="Preview" className="min-w-0">
      <div className="relative flex h-[min(68vh,44rem)] min-h-80 items-center justify-center overflow-hidden rounded-tile border border-line bg-[#f1e9d8] max-lg:h-[min(62vh,calc(100vw-2rem))]">
        <Stage job={job} busy={busy} onRecheck={onRecheck} />
      </div>

      {/* One place announces changes to screen readers. */}
      <p role="status" className="sr-only">
        {busy === "sending"
          ? "Sending your request."
          : busy === "recovering"
            ? "Checking what happened to your last request."
            : job
              ? `${STATUS_LABEL[job.status]}. ${job.message ?? ""}`
              : ""}
      </p>

      {job && (
        <div className="mt-3 flex flex-wrap items-start justify-between gap-x-8 gap-y-3">
          <div className="min-w-0 flex-1 basis-80">
            <p className="max-h-24 overflow-y-auto leading-relaxed break-words" tabIndex={job.prompt.length > 300 ? 0 : undefined}>
              {job.prompt}
            </p>
            <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-soft">
              <ModeBadge mode={job.mode} />
              <span>{modelLabel(job)}</span>
              <span>{job.aspectRatio}</span>
              {job.width && (
                <span>
                  {job.width} × {job.height}
                </span>
              )}
              {job.costCredits !== null && (
                <span>
                  {job.costCredits} {job.costCredits === 1 ? "credit" : "credits"}
                </span>
              )}
              <CreatedAt job={job} />
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {job.status === "completed" && (
              <a className="btn" href={`${imageUrl}?download`} download>
                Download
              </a>
            )}
            <button type="button" className="btn" onClick={() => onCopy(job)}>
              {copied ? "Copied" : "Copy prompt"}
            </button>
            <button type="button" className="btn" onClick={() => onReuse(job)}>
              Reuse settings
            </button>
            {!isPending(job.status) && (
              <button type="button" className="btn btn-risk" onClick={() => onDelete(job)}>
                Delete
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

function Stage({ job, busy, onRecheck }: Pick<Props, "job" | "busy" | "onRecheck">) {
  if (busy) {
    return (
      <Working title={busy === "sending" ? "Sending" : "Reconnecting"}>
        {busy === "sending" ? PENDING_TEXT.submitting : "Checking what happened to your last request. Nothing is sent again."}
      </Working>
    );
  }
  if (!job) {
    return (
      <>
        <div aria-hidden className="motif absolute inset-0 opacity-25" />
        <Note title="Your first image will appear here">
          Write a prompt, or choose “Try an example”, then select Generate. Demo mode is free and works offline.
        </Note>
      </>
    );
  }
  switch (job.status) {
    case "completed":
      return (
        <img
          key={job.id}
          src={`/api/jobs/${job.id}/image`}
          alt={imageAlt(job)}
          width={job.width ?? undefined}
          height={job.height ?? undefined}
          className="h-full w-full object-contain"
        />
      );
    case "failed":
    case "unconfirmed":
      return (
        <Note title={job.status === "failed" ? "This image wasn’t made" : STATUS_LABEL.unconfirmed} tone="problem">
          {job.message}
          {job.status === "unconfirmed" && !job.canRecheck && (
            <>
              {" "}
              MuAPI can’t look it up for us, so check the usage history in your MuAPI account before you generate it again.
              The studio won’t resend it.
            </>
          )}
          {job.canRecheck && (
            <button type="button" className="btn mx-auto mt-4 flex" onClick={() => onRecheck(job)}>
              Check again (free)
            </button>
          )}
        </Note>
      );
    default:
      return (
        <Working title={STATUS_LABEL[job.status]}>
          {job.message ?? PENDING_TEXT[job.status]} You can close or reload this page.
        </Working>
      );
  }
}

function Working({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <div aria-hidden className="motif motif-working absolute inset-0" />
      <Note title={title}>{children}</Note>
    </>
  );
}

function Note({ title, tone, children }: { title: string; tone?: "problem"; children: ReactNode }) {
  return (
    <div
      className={`relative m-4 max-w-md rounded-tile border px-6 py-5 text-center ${
        tone ? "border-clay bg-clay-wash" : "border-line bg-card"
      }`}
    >
      <h2 className="font-display text-xl font-semibold text-balance">{title}</h2>
      <div className="mt-1.5 leading-relaxed break-words">{children}</div>
    </div>
  );
}
