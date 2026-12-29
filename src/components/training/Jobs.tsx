import { useState } from "react";
import { isTrainingActive, type TrainingJob, type TrainingState } from "@/lib/training";
import { fileSize } from "../library/shared";
import { minutes, picture, Shot, type Act } from "./shared";

const STATUS: Record<TrainingJob["status"], string> = { waiting: "Waiting", starting: "Starting", training: "Training", pausing: "Pausing", paused: "Paused", resuming: "Resuming", stopping: "Stopping", testing: "Testing", done: "Finished", failed: "Failed", canceled: "Canceled", interrupted: "Interrupted" };
const when = (time: number) => new Date(time).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" });

function Actions({ job, act }: { job: TrainingJob; act: Act }) {
  const { id, status } = job;
  return (
    <div className="flex flex-wrap gap-2">
      {(status === "training" || status === "pausing") && <button type="button" className="btn" disabled={status === "pausing"} onClick={() => void act("pause", { job: id })}>Pause training</button>}
      {(status === "paused" || (job.resumable && !isTrainingActive(status))) && <button type="button" className="btn btn-main" onClick={() => void act("resume", { job: id })}>Resume training</button>}
      {isTrainingActive(status) && status !== "testing" && <button type="button" className="btn btn-risk" disabled={status === "stopping"} onClick={() => void act("cancel", { job: id })}>Cancel training</button>}
    </div>
  );
}

export function JobQueue({ state, act }: { state: TrainingState; act: Act }) {
  if (state.jobs.length === 0) return <p>Nothing has been queued yet. Approve a dataset first, under <strong>Training Datasets</strong>.</p>;
  return (
    <ul className="divide-y divide-line border-y border-line">
      {[...state.jobs].reverse().map((job) => (
        <li key={job.id} data-job={job.id} data-status={job.status} className="flex flex-wrap items-center gap-x-5 gap-y-2 py-4">
          <div className="min-w-0 flex-1 basis-64">
            <p className="font-medium">{job.name}</p>
            <p className="text-sm text-soft">{job.config.resolution} px, rank {job.config.rank}, {job.steps} steps. Queued {when(job.createdAt)}{job.startedAt && job.finishedAt && `, took ${minutes((job.finishedAt - job.startedAt) / 60_000)}`}</p>
          </div>
          <div className="basis-72 text-sm">
            <p className="font-semibold">{STATUS[job.status]}{job.step > 0 && job.step < job.steps && `, step ${job.step} of ${job.steps}`}</p>
            {job.message && <p className="text-soft">{job.message}</p>}
          </div>
          <Actions job={job} act={act} />
        </li>
      ))}
    </ul>
  );
}

export function Progress({ state, act }: { state: TrainingState; act: Act }) {
  const [log, setLog] = useState<{ job: string; text: string } | null>(null);
  const job = state.jobs.find(({ status }) => isTrainingActive(status) && status !== "waiting") ?? [...state.jobs].reverse().find(({ startedAt }) => startedAt);
  const { gpu } = state;
  if (!job) return <p>Nothing has been trained yet.</p>;
  const percent = Math.floor((100 * job.step) / job.steps);
  const facts: [string, string][] = [
    ["Epoch", `${job.epoch} of ${job.epochs}`],
    ["Steps", `${job.step} done, ${job.steps - job.step} to go`],
    ["Time left", job.status === "training" && job.secondsLeft !== null ? minutes(job.secondsLeft / 60) : "–"],
    ["Average loss", job.loss === null ? "–" : job.loss.toFixed(4)],
    ["Speed", job.secondsPerStep ? `${job.secondsPerStep.toFixed(2)} s per step` : "–"],
    ["Trains on", job.device ?? "–"],
    ...(gpu ? ([["Graphics card", `${gpu.busy}% busy, ${gpu.temperature} °C`], ["Graphics memory", `${(gpu.usedMb / 1024).toFixed(1)} of ${(gpu.totalMb / 1024).toFixed(1)} GB`]] as [string, string][]) : []),
    ["Highest use by training", job.peakMb ? `${(job.peakMb / 1024).toFixed(1)} GB` : "–"],
  ];
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-display text-xl font-semibold">{job.name}: {STATUS[job.status]}</h3>
        <Actions job={job} act={act} />
      </div>
      {job.message && <p className="mt-1 text-soft">{job.message}</p>}
      <div className="mt-3 flex items-center gap-3">
        <progress aria-label="Training progress" className="h-3 flex-1 accent-cobalt" value={job.step} max={job.steps} />
        <span className="w-12 text-right font-semibold">{percent}%</span>
      </div>
      <dl className="mt-4 grid gap-x-8 sm:grid-cols-2">
        {facts.map(([name, value]) => <div key={name} className="flex justify-between gap-4 border-b border-line py-2"><dt className="text-soft">{name}</dt><dd className="text-right font-medium">{value}</dd></div>)}
      </dl>
      <h4 className="mt-6 font-display text-lg font-semibold">Validation pictures</h4>
      {job.samples.length === 0 ? <p className="text-soft">Two are made after every fifth of the training, always with the same words and seed.</p> : (
        <ul className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-5">{job.samples.map((name) => <li key={name}><Shot src={picture(job.dataset, name)} alt={`Validation picture ${name.split("/").at(-1)}`} className="w-full" /></li>)}</ul>
      )}
      <button type="button" className="btn mt-5" onClick={async () => {
        const answer = (await fetch(`/api/training/images?log=${job.id}`, { cache: "no-store" }).then((response) => response.json(), () => null)) as { log?: string } | null;
        setLog({ job: job.id, text: answer?.log || "The log is empty." });
      }}>{log?.job === job.id ? "Refresh the log" : "Show the log"}</button>
      {log?.job === job.id && <pre className="mt-3 max-h-96 overflow-auto rounded-tile border border-line bg-card p-3 text-xs whitespace-pre-wrap">{log.text}</pre>}
    </>
  );
}

export function Finished({ state, act, onUse, onOpenFolder }: { state: TrainingState; act: Act; onUse: (job: TrainingJob) => void; onOpenFolder: ((dataset: string) => void) | null }) {
  const done = state.jobs.filter(({ output }) => output).reverse();
  if (done.length === 0) return <p>No LoRA has been finished yet.</p>;
  return (
    <ul className="divide-y divide-line border-y border-line">
      {done.map((job) => (
        <li key={job.id} className="flex flex-wrap items-start gap-x-5 gap-y-3 py-4">
          <div className="min-w-0 flex-1 basis-80">
            <p className="font-medium">{job.output!.file}</p>
            <p className="text-sm break-all text-soft">{job.output!.path}, {fileSize(job.output!.size)}, SHA-256 {job.output!.sha256.slice(0, 16)}…</p>
            <p className={`mt-1 text-sm ${job.verdict?.good === false ? "text-clay" : ""}`}>{job.status === "testing" ? "Being tested." : (job.verdict?.text ?? job.message ?? "Not tested yet.")}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn" disabled={job.status === "testing"} onClick={() => void act("test", { job: job.id })}>Test LoRA</button>
            <button type="button" className="btn btn-main" onClick={() => onUse(job)}>Use LoRA</button>
            {onOpenFolder && <button type="button" className="btn" onClick={() => onOpenFolder(job.dataset)}>Open output folder</button>}
          </div>
        </li>
      ))}
    </ul>
  );
}

export function Compare({ state }: { state: TrainingState }) {
  const tested = state.jobs.filter(({ comparison }) => comparison.length > 0).reverse();
  const [chosen, setChosen] = useState("");
  const job = tested.find(({ id }) => id === chosen) ?? tested[0];
  if (!job) return <p>Nothing to compare yet. A finished LoRA is tested by itself.</p>;
  return (
    <>
      <label className="text-sm font-semibold">LoRA <select className="ml-2 min-h-10 rounded-tile border border-edge bg-card px-3 font-normal" value={job.id} onChange={({ target }) => setChosen(target.value)}>{tested.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></label>
      {job.verdict && <p className={`mt-3 leading-relaxed ${job.verdict.good ? "" : "text-clay"}`}>{job.verdict.text}</p>}
      <p className="mt-1 text-sm text-soft">Each row has the same words and the same seed ({job.config.seed}). Only the strength differs.</p>
      {[...new Set(job.comparison.map(({ prompt }) => prompt))].map((prompt) => (
        <section key={prompt} className="mt-6">
          <h4 className="font-medium">{prompt}</h4>
          <ul className="mt-2 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {job.comparison.filter((each) => each.prompt === prompt).map((each) => (
              <li key={each.job}>
                {each.status === "completed" ? <Shot src={`/api/jobs/${each.job}/image`} alt={`${prompt}, strength ${each.strength}`} className="w-full" /> : <p className="flex aspect-[3/4] items-center justify-center rounded-tile border border-line bg-card text-sm text-soft">{each.status === "failed" ? "Failed" : "Waiting"}</p>}
                <p className="mt-1 text-sm"><strong>{each.strength === 0 ? "Without it" : `Strength ${each.strength.toFixed(1)}`}</strong>{each.likeness != null && `, likeness ${each.likeness.toFixed(2)}`}</p>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
