/* eslint-disable @next/next/no-img-element -- the user's own local files, which have no captions */
import type { JobView } from "@/lib/jobs";
import { imageAlt } from "./JobDetails";

/** The finished file, whichever kind it is. */
export function Result({ job, part = 0 }: { job: JobView; part?: number }) {
  const url = `/api/jobs/${job.id}/image${part ? `?file=${part}` : ""}`;
  const label = `Result for the prompt: ${job.prompt || "none"}`;
  if (job.media === "video") return <video key={url} controls loop playsInline preload="metadata" src={url} aria-label={label} className="h-full w-full object-contain" />;
  if (job.media === "audio") return <audio key={url} controls preload="metadata" src={url} aria-label={label} className="w-[min(32rem,90%)]" />;
  return <img key={url} src={url} alt={imageAlt(job)} width={(part === 0 && job.width) || undefined} height={(part === 0 && job.height) || undefined} className="h-full w-full object-contain" />;
}

/** A small, silent version for lists. */
export function Thumbnail({ job }: { job: JobView }) {
  const url = `/api/jobs/${job.id}/image`;
  if (job.media === "video") return <video muted playsInline preload="metadata" src={`${url}#t=0.1`} aria-hidden tabIndex={-1} className="h-full w-full object-cover" />;
  if (job.media === "audio") return <span aria-hidden className="flex h-10 items-center gap-1">{[3, 7, 5, 9, 4, 8, 6, 3].map((height, at) => <span key={at} className="w-1.5 bg-cobalt" style={{ height: `${height * 10}%` }} />)}</span>;
  return <img src={url} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />;
}
