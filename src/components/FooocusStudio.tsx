import { useCallback, useEffect, useState } from "react";
import type { FooocusAction, FooocusFile, FooocusView } from "@/lib/fooocus";
import type { Confirmation } from "./ConfirmDialog";

const STATE: Record<FooocusView["state"], string> = {
  offline: "Not connected",
  missing: "Not installed",
  stopped: "Stopped",
  starting: "Starting…",
  running: "Running",
  failed: "Stopped after an error",
};
const DOING: Record<FooocusAction, string> = { start: "Starting…", stop: "Stopping…", restart: "Restarting…", models: "Looking…" };
const LOST = "The studio server isn’t answering. Trying again.";

/** Starts and stops Fooocus, which has a page of its own. Everything shown here comes from the program that looks after it. */
export function FooocusStudio({ onConfirm }: { onConfirm: (request: Confirmation) => void }) {
  const [view, setView] = useState<FooocusView | null>(null);
  const [doing, setDoing] = useState<FooocusAction | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [lost, setLost] = useState(false);

  const read = useCallback(async () => {
    try {
      const response = await fetch("/api/fooocus", { cache: "no-store" });
      if (!response.ok) throw new Error();
      setView((await response.json()) as FooocusView);
      setLost(false);
    } catch {
      setLost(true);
    }
  }, []);
  const state = view?.state;
  useEffect(() => {
    if (doing) return; // its answer is newer
    const first = setTimeout(() => void read(), 0);
    const timer = setInterval(() => void read(), state === "starting" ? 1500 : 5000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [read, state, doing]);

  const act = async (action: FooocusAction) => {
    setDoing(action);
    setProblem(null);
    try {
      const response = await fetch("/api/fooocus", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) });
      const answer = (await response.json()) as FooocusView & { error?: string };
      if (response.ok) setView(answer);
      else setProblem(answer.error ?? "That didn’t work.");
    } catch {
      setProblem(LOST);
    } finally {
      setDoing(null);
    }
  };
  const ask = (action: "stop" | "restart") =>
    onConfirm({
      title: action === "stop" ? "Stop Fooocus?" : "Restart Fooocus?",
      body: "A picture that is being made now is lost. Finished pictures are kept.",
      action: action === "stop" ? "Stop" : "Restart",
      onConfirm: () => void act(action),
    });

  const on = state === "running" || state === "starting";
  const button = (action: FooocusAction, label: string, press: () => void, main = false) => (
    <button type="button" className={main ? "btn btn-main" : "btn"} disabled={doing !== null} onClick={press}>
      {doing === action ? DOING[action] : label}
    </button>
  );
  const message = problem ?? view?.problem ?? (lost ? LOST : null);

  return (
    <>
      <h2 className="font-display text-3xl font-semibold">Fooocus</h2>
      <p className="mt-2 max-w-prose leading-relaxed text-soft">
        A separate program for SDXL pictures, with its own page, styles and picture folder. It runs on this computer’s NVIDIA card and uses the models and LoRAs that are already here. Fooocus and the studio take turns on the card: whoever comes second waits and starts by itself.
      </p>
      {message && <p role="alert" className="mt-5 rounded-tile border border-clay bg-clay-wash px-4 py-3 leading-relaxed">{message}</p>}
      {!view ? (
        !lost && <p className="mt-6 text-soft">Looking for Fooocus…</p>
      ) : (
        <>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <p role="status" className="mr-3 font-display text-xl font-semibold">{STATE[view.state]}</p>
            {view.state === "running" && view.url && <a className="btn btn-main" href={view.url} target="_blank" rel="noreferrer">Open Fooocus</a>}
            {(view.state === "stopped" || view.state === "failed") && button("start", "Start Fooocus", () => void act("start"), true)}
            {on && button("stop", "Stop", () => ask("stop"))}
            {view.state === "running" && button("restart", "Restart", () => ask("restart"))}
          </div>
          {view.state === "starting" && <p className="mt-3 leading-relaxed text-soft">The first model is being loaded. This usually takes less than a minute.</p>}
          {view.state === "missing" && <Terminal text="Fooocus needs its own Python and PyTorch, about 3 GB. Install them once in a terminal, in the folder of this app:" command="./fooocus.sh install" />}
          {view.state === "offline" && <Terminal text="The studio can’t reach Fooocus. It is part of the Docker and web versions on Linux. With Docker, connect it in a terminal, in the folder of this app:" command="./run.sh fooocus" />}
          {view.state !== "offline" && (
            <dl aria-label="Fooocus status" className="mt-8 grid gap-x-8 sm:grid-cols-2">
              <Fact name="Address" value={view.url ?? "None while it is stopped"} />
              <Fact name="Version" value={view.version ?? "Unknown"} />
              <Fact name="Graphics card" value={view.gpu ? `${view.gpu.name}, ${(view.gpu.usedMb / 1024).toFixed(1)} of ${(view.gpu.totalMb / 1024).toFixed(1)} GB used` : "No NVIDIA card was found"} />
              <Fact name="Running since" value={view.startedAt ? new Date(view.startedAt).toLocaleString("en") : "Not running"} />
            </dl>
          )}
          {view.models && (
            <section aria-labelledby="fooocus-models" className="mt-8">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 id="fooocus-models" className="font-display text-xl font-semibold">Models it can use</h3>
                {button("models", "Look again", () => void act("models"))}
              </div>
              <p className="mt-2 leading-relaxed break-words text-soft">
                {view.models.roots.length > 0 ? `From ${view.models.roots.join(", ")}. Files are linked, not copied.` : "No model folder was found."}
                {on && " Fooocus shows new files after Refresh All Files on its Models tab."}
              </p>
              {view.models.missing.map((place) => <p key={place} className="mt-2 break-words text-clay">This folder isn’t there: {place}</p>)}
              <div className="mt-4 grid gap-3">
                <Files title="Checkpoints" files={view.models.checkpoint} />
                <Files title="LoRAs" files={view.models.lora} />
                <Files title="VAE" files={view.models.vae} />
                <Files title="Embeddings" files={view.models.embedding} />
                <Files title="ControlNet" files={view.models.controlnet} />
              </div>
            </section>
          )}
        </>
      )}
    </>
  );
}

const Fact = ({ name, value }: { name: string; value: string }) => (
  <div className="flex justify-between gap-4 border-b border-line py-2">
    <dt className="text-soft">{name}</dt>
    <dd className="text-right font-medium break-words">{value}</dd>
  </div>
);

const Terminal = ({ text, command }: { text: string; command: string }) => (
  <div className="mt-4 max-w-prose leading-relaxed">
    <p>{text}</p>
    <pre className="mt-2 overflow-x-auto rounded-tile bg-wash px-4 py-3">{command}</pre>
  </div>
);

const Files = ({ title, files }: { title: string; files: FooocusFile[] }) =>
  files.length === 0 ? (
    <p className="rounded-tile border border-line bg-card px-4 py-3 text-soft">{title}: none found</p>
  ) : (
    <details className="rounded-tile border border-line bg-card px-4 py-3">
      <summary className="cursor-pointer font-semibold">{title}: {files.length}</summary>
      <ul className="mt-2 grid gap-x-8 sm:grid-cols-2">
        {files.map(({ name, family, bytes }) => (
          <li key={name} className="flex justify-between gap-4 border-b border-line py-1.5 text-sm">
            <span className="min-w-0 break-all">{name}</span>
            <span className="shrink-0 text-soft">{family === "sd15" ? "SD 1.5, only as refiner · " : family === "refiner" ? "Refiner · " : ""}{bytes < 1e8 ? `${Math.max(1, Math.round(bytes / 1e6))} MB` : `${(bytes / 1e9).toFixed(1)} GB`}</span>
          </li>
        ))}
      </ul>
    </details>
  );
