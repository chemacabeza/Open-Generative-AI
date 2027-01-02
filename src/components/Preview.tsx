import { useState, type ReactNode } from "react";
import { faceWarning, inMixer, isPending, needsReview, problemTitle, type JobInput, type JobView } from "@/lib/jobs";
import { Result } from "./Result";
import { CreatedAt, ModeBadge, modelLabel, STATUS_LABEL } from "./JobDetails";

interface Props {
  job: JobView | null;
  busy: "sending" | "recovering" | null;
  copied: boolean;
  onCopy: (job: JobView) => void;
  onReuse: (job: JobView) => void;
  onDelete: (job: JobView) => void;
  onRecheck: (job: JobView) => void;
  onCancel: (job: JobView) => void;
  onRetry: (job: JobView) => void;
  /** Keeps a picture that doesn't show everybody who was asked for. */
  onAccept: (job: JobView) => void;
  /** The model that is chosen in the form, when this picture was made with another one. */
  chosen: { label: string; /** Makes this picture with it. Null when its LoRAs don't go with that model. */ input: JobInput | null } | null;
  onMake: (input: JobInput) => void;
  /** Null in the web version. */
  onOpenFolder: (() => void) | null;
  /** Takes a finished picture to the editor. Null when nothing here can edit. */
  onEdit: ((job: JobView, part: number) => void) | null;
  onMixer: ((job: JobView) => void) | null;
  /** What to say before there is anything. */
  empty?: { title: string; text: string };
}

const PENDING_TEXT = {
  submitting: "Sending your request.",
  queued: "Waiting for a turn to start.",
  processing: "Your image is being made.",
};

export function Preview({ job, busy, copied, onCopy, onReuse, onDelete, onRecheck, onCancel, onRetry, onAccept, onMake, chosen: other, onOpenFolder, onEdit, onMixer, empty }: Props) {
  const [chosen, setChosen] = useState<{ id: string; part: number } | null>(null);
  const part = job && chosen?.id === job.id && chosen.part < job.files ? chosen.part : 0;
  const imageUrl = job && `/api/jobs/${job.id}/image`;
  return (
    <section aria-label="Preview" className="min-w-0">
      <div className="relative flex h-[min(68vh,44rem)] min-h-80 items-center justify-center overflow-hidden rounded-tile border border-line bg-mat max-lg:h-[min(62vh,calc(100vw-2rem))]">
        <Stage job={job} part={part} empty={empty} busy={busy} onRecheck={onRecheck} onCancel={onCancel} onRetry={onRetry} onMake={onMake} other={other} />
      </div>
      {job && !busy && <Review job={job} onAccept={onAccept} onRetry={onRetry} onDelete={onDelete} />}
      {job && job.files > 1 && !busy && (
        <div role="group" aria-label="Results" className="mt-2 flex flex-wrap gap-2">
          {Array.from({ length: job.files }, (_, at) => (
            <button key={at} type="button" aria-pressed={part === at} className={`btn ${part === at ? "border-cobalt bg-wash text-cobalt-deep" : ""}`} onClick={() => setChosen({ id: job.id, part: at })}>
              {at + 1}
            </button>
          ))}
        </div>
      )}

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
              {job.prompt || "No prompt"}
            </p>
            <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-soft">
              <ModeBadge mode={job.mode} />
              <span>Model: {modelLabel(job)}</span>
              {job.aspectRatio && <span>{job.aspectRatio}</span>}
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
            {other && !isPending(job.status) && <p className="mt-1 text-sm text-soft">This is the model of this image. The form is set to {other.label}, which the next one will use.</p>}
            {job.settings && (
              <p className="mt-1 text-sm break-words text-soft">
                {job.settings.steps} steps, guidance {job.settings.guidance}, seed {job.settings.seed}
                {job.settings.sampler && `, sampler ${job.settings.sampler}`}
                {job.device && `, on ${job.device}`}
                {job.settings.negativePrompt && `. Avoiding: ${job.settings.negativePrompt}`}
              </p>
            )}
            {job.settings?.edit && <p className="mt-1 text-sm text-soft">Changed from a picture{job.settings.edit.mask && ", in part"}, at strength {job.settings.edit.strength}</p>}
            {job.cloud && Object.keys(job.cloud.values).length > 0 && (
              <p className="mt-1 text-sm break-words text-soft">
                {Object.entries(job.cloud.values).filter(([key, value]) => key !== "aspect_ratio" && typeof value !== "object").map(([key, value]) => `${key.replaceAll("_", " ")} ${value === true ? "on" : value === false ? "off" : value}`).join(", ")}
              </p>
            )}
            {job.settings?.loras && (
              <p className="mt-1 text-sm break-words text-soft">
                LoRAs: {job.settings.loras.map(({ name, versionName, strength }) => `${name}${versionName ? ` ${versionName}` : ""} at ${strength.toFixed(2)}`).join(", ")}
              </p>
            )}
            {job.provenance && <Exactly job={job} />}
          </div>
          <div className="flex flex-wrap gap-2">
            {job.status === "completed" && (
              <a className="btn" href={`${imageUrl}?download${part ? `&file=${part}` : ""}`} download>
                Download
              </a>
            )}
            {onMixer && inMixer(job) && <button type="button" className="btn" onClick={() => onMixer(job)}>Open in LoRA Mixer</button>}
            {onEdit && job.status === "completed" && job.media === "image" && (
              <button type="button" className="btn" onClick={() => onEdit(job, part)}>
                Edit this picture
              </button>
            )}
            {onOpenFolder && (
              <button type="button" className="btn" onClick={onOpenFolder}>
                Open image folder
              </button>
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

/** Enough to find the very same files again. */
function Exactly({ job: { provenance, settings } }: { job: JobView }) {
  const { file, sha256, repo, revision, engine, backend, loras } = provenance!;
  return (
    <details className="mt-1 text-sm text-soft">
      <summary className="cursor-pointer">Files used</summary>
      <ul className="mt-1 grid gap-1 break-all">
        <li>
          Model: {file}
          {sha256 && `, SHA-256 ${sha256}`}
          {repo && `, from ${repo} at ${revision}`}
        </li>
        {settings?.loras?.map((lora, index) => (
          <li key={lora.sha256}>
            LoRA {index + 1}: {lora.name} at {lora.strength.toFixed(2)}
            {lora.modelId && `, Civitai model ${lora.modelId}, version ${lora.versionId}`}, SHA-256 {lora.sha256}
            {loras?.[index]?.tensors ? `, ${loras[index].tensors} weights applied` : ""}
          </li>
        ))}
        <li>
          Engine: {engine}
          {backend && `, on ${backend}`}
        </li>
      </ul>
    </details>
  );
}

function Stage({ job, part, empty, busy, other, onRecheck, onCancel, onRetry, onMake }: Pick<Props, "job" | "empty" | "busy" | "onRecheck" | "onCancel" | "onRetry" | "onMake"> & { part: number; other: Props["chosen"] }) {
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
        <Note title={empty?.title ?? "Your first image will appear here"}>
          {empty?.text ?? "Write a prompt, or choose “Try an example”, then select Generate. Demo mode is free and works offline."}
        </Note>
      </>
    );
  }
  switch (job.status) {
    case "completed":
      return <Result job={job} part={part} />;
    case "cancelled":
    case "failed":
    case "unconfirmed":
      return (
        <Note title={problemTitle(job) ?? (job.status === "failed" ? job.media === "image" ? "This image wasn’t made" : `This ${job.media === "video" ? "video" : "sound"} wasn’t made` : STATUS_LABEL[job.status])} tone={job.status === "cancelled" ? undefined : "problem"}>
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
          {job.mode === "local" && (
            <button type="button" className="btn mx-auto mt-4 flex" onClick={() => onRetry(job)}>
              {other ? `Generate again with ${modelLabel(job)}` : "Generate again"}
            </button>
          )}
          {job.mode === "local" && other?.input && (
            <button type="button" className="btn mx-auto mt-2 flex" onClick={() => onMake(other.input!)}>
              Generate with {other.label}
            </button>
          )}
        </Note>
      );
    default:
      return (
        <Working title={STATUS_LABEL[job.status]}>
          <Progress message={job.message} />
          {job.message ?? (job.status === "processing" && job.media !== "image" ? `Your ${job.media === "video" ? "video" : "sound"} is being made.` : PENDING_TEXT[job.status])}{" "}
          {job.mode === "local" ? "Keep Open Generative AI open until it’s done." : "You can close or reload this page."}
          {job.mode === "local" && job.status !== "submitting" && (
            <button type="button" className="btn mx-auto mt-4 flex" onClick={() => onCancel(job)}>
              Cancel
            </button>
          )}
        </Working>
      );
  }
}

/** A finished picture that doesn't show everybody who was asked for. It is shown, and the user decides. */
function Review({ job, onAccept, onRetry, onDelete }: Pick<Props, "onAccept" | "onRetry" | "onDelete"> & { job: JobView }) {
  const warning = faceWarning(job);
  if (!warning) return null;
  if (!needsReview(job)) return <p className="mt-2 text-sm text-soft">{warning}</p>;
  return (
    <div role="group" aria-label="Check this image" className="mt-3 rounded-tile border border-clay bg-clay-wash px-4 py-3">
      <p className="leading-relaxed">{warning} Keep it, or make another one.</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" className="btn" onClick={() => onAccept(job)}>Keep this image</button>
        <button type="button" className="btn" onClick={() => onRetry(job)}>Generate again</button>
        <button type="button" className="btn btn-risk" onClick={() => onDelete(job)}>Discard</button>
      </div>
    </div>
  );
}

/** The engine's own step count. Nothing is shown while there is none, such as when the model loads. */
function Progress({ message }: { message: string | null }) {
  const [, step, steps] = /^Step (\d+) of (\d+)/.exec(message ?? "") ?? [];
  return steps ? <progress aria-label="Image progress" className="mt-2 mb-3 block h-2 w-full accent-cobalt" value={Number(step)} max={Number(steps)} /> : null;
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
