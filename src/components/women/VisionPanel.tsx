import type { VisionProgress } from "@/lib/prompts";
import { minutes } from "../training/shared";
import type { PromptsAct } from "./usePrompts";

const STATE: Record<VisionProgress["state"], string> = { running: "Reading your photographs", paused: "Paused", waiting: "Waiting", finished: "All photographs are read", unavailable: "Waiting for Ollama" };

/** How far the vision model is with writing prompts for photographs that were published without one. */
export function VisionPanel({ progress, act }: { progress: VisionProgress; act: PromptsAct }) {
  const { state, unique, done, failed, remaining, pace, gpu } = progress;
  const percent = unique > 0 ? Math.floor((100 * done) / unique) : 0;
  const started = done + failed > 0;
  const facts: [string, string][] = [
    ["Reference photographs", progress.references.toLocaleString("en")],
    ["Unique pictures", unique.toLocaleString("en")],
    ["Original prompts", String(progress.originals)],
    ["AI prompts completed", done.toLocaleString("en")],
    ["Remaining", remaining.toLocaleString("en")],
    ["Failed", String(failed)],
    ["Time left", remaining === 0 ? "None" : progress.secondsLeft === null ? "Known after the first one" : minutes(progress.secondsLeft / 60)],
    ["Per picture", pace === null ? "–" : `${Math.round(pace)} s`],
    ["Vision model", progress.model ?? "Found when it starts"],
    ["It runs on", progress.device ? `the ${progress.device}` : "Nothing now"],
    ["Processor in use", progress.cpu === null ? "–" : `${progress.cpu} %`],
    ["Graphics card in use", gpu ? `${gpu.busy} %, ${(gpu.usedMb / 1024).toFixed(1)} of ${Math.round(gpu.totalMb / 1024)} GB` : "Not visible here"],
  ];
  return (
    <section aria-label="Reading photographs" className="rounded-2xl border border-line bg-card p-4">
      <div className="flex flex-wrap items-center gap-3">
        <p role="status" className="min-w-0 flex-1 font-semibold">{STATE[state]} <span className="font-normal text-soft">· {done} of {unique}, {percent} %</span></p>
        <div className="flex flex-wrap gap-2">
          {state === "paused" && <button type="button" className="btn btn-main rounded-xl" onClick={() => void act("start")}>{started ? "Resume" : "Start"}</button>}
          {(state === "running" || state === "waiting" || state === "unavailable") && <button type="button" className="btn rounded-xl" onClick={() => void act("pause")}>Pause</button>}
          <button type="button" className="btn rounded-xl" disabled={failed === 0} onClick={() => void act("retry")}>Retry Failed</button>
        </div>
      </div>
      <progress className="mt-3 h-2 w-full" aria-label="Photographs read" value={done} max={Math.max(1, unique)} />
      {progress.message && <p className="mt-2 text-sm leading-relaxed">{progress.message}</p>}
      <details className="mt-2" open={state !== "finished"}>
        <summary className="cursor-pointer text-sm font-semibold">Details</summary>
        <dl className="mt-3 grid grid-cols-2 gap-x-5 gap-y-3 text-sm sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6">
          {facts.map(([name, value]) => <div key={name} className="min-w-0"><dt className="text-soft">{name}</dt><dd className="font-medium break-words">{value}</dd></div>)}
        </dl>
        <p className="mt-3 text-sm leading-relaxed text-soft">Your photographs are read on this computer and are never sent anywhere. While a LoRA trains or a photograph is made, only the processor is used, so this takes longer.{progress.missing > 0 && ` ${progress.missing} pictures on Civitai aren’t on this computer yet.`}</p>
      </details>
    </section>
  );
}
