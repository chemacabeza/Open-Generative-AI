import { useCallback, useEffect, useRef, useState } from "react";
import { CONFIG_LIMITS, isTrainingActive, RESOLUTIONS, type TrainingConfig, type TrainingJob, type TrainingState } from "@/lib/training";
import { FIELD, fileSize, plural } from "../library/shared";
import { Datasets } from "./Datasets";
import { Compare, Finished, JobQueue, Progress } from "./Jobs";
import { Rights, type Act } from "./shared";

const TABS = { civitai: "Civitai Import", local: "Local Images", datasets: "Training Datasets", config: "Training Configuration", queue: "Training Queue", progress: "Training Progress", loras: "Generated LoRAs", compare: "Compare Results" } as const;
type Tab = keyof typeof TABS;

export function TrainingStudio({ start, inBrowser, creator, onUse }: { /** A dataset to begin with. */ start: string | null; inBrowser: boolean; creator: string; onUse: (job: TrainingJob) => void }) {
  const [state, setState] = useState<TrainingState | null>(null);
  const [tab, setTab] = useState<Tab>(start ? "datasets" : "civitai");
  const [problem, setProblem] = useState<string | null>(null);
  const [opened, setOpened] = useState<string | null>(start);
  const tabs = useRef<HTMLDivElement>(null);

  const read = useCallback(async () => {
    const response = await fetch("/api/training", { cache: "no-store" }).catch(() => null);
    if (response?.ok) setState((await response.json()) as TrainingState);
    else setProblem("The studio server isn’t answering. Trying again.");
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the answer arrives later
    void read();
    const timer = setInterval(() => void read(), 2000);
    return () => clearInterval(timer);
  }, [read]);

  const act: Act = async (action, body) => {
    setProblem(null);
    const response = await fetch("/api/training", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, action }) }).catch(() => null);
    const answer = (await response?.json().catch(() => null)) as (TrainingState & { created?: string; error?: string }) | null | undefined;
    if (response?.ok && answer) {
      setState(answer);
      return answer;
    }
    setProblem(answer?.error ?? "The studio server isn’t answering. Try again in a moment.");
    return null;
  };

  const heading = <h2 className="font-display text-2xl font-semibold">LoRA Training Studio</h2>;
  if (!state) return <>{heading}<p className="mt-4 text-soft">{problem ?? "Reading the training folder."}</p></>;
  const names = Object.keys(TABS) as Tab[];
  const running = state.jobs.filter(({ status }) => isTrainingActive(status)).length;
  const openFolder = (dataset: string) => void fetch("/desktop/open-training", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dataset }) }).then((response) => !response.ok && setProblem("The folder couldn’t be opened."), () => setProblem("The folder couldn’t be opened."));
  return (
    <>
      {heading}
      <p className="mt-1 text-soft">Teaches SDXL one subject from your own pictures, on this computer. {state.gpu ? `${state.gpu.name} found.` : state.mac ? "Training needs an NVIDIA card, which a Mac doesn’t have. Your datasets can be seen here. To train, use Remote Mode in Settings." : "No NVIDIA card was found, so training can’t start."}</p>
      {[state.problem, problem].filter(Boolean).map((each) => <p key={each} role="alert" className="mt-4 rounded-tile border border-clay bg-clay-wash px-4 py-3">{each}</p>)}
      {state.problems.length > 0 && (
        <div role="alert" className="mt-4 rounded-tile border border-clay bg-clay-wash px-4 py-3">
          <ul>{state.problems.map((each, at) => <li key={at}>{each}</li>)}</ul>
          <button type="button" className="btn mt-2" onClick={() => void act("dismiss")}>Dismiss</button>
        </div>
      )}
      {state.task && (
        <div role="status" className="mt-4 rounded-tile border border-line bg-card px-4 py-3">
          <p className="font-medium">{state.task.label}{state.task.total > 0 && `, ${state.task.done} of ${state.task.total}`}{state.waitingTasks > 0 && `. ${plural(state.waitingTasks, "more task")} waiting`}</p>
          <progress className="mt-1 h-2 w-full accent-cobalt" aria-label="Task progress" {...(state.task.total > 0 && { value: state.task.done, max: state.task.total })} />
        </div>
      )}
      <div ref={tabs} role="tablist" aria-label="Training" className="mt-5 flex gap-1 overflow-x-auto border-b border-line" onKeyDown={(event) => {
        const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
        if (!step) return;
        const next = names[(names.indexOf(tab) + step + names.length) % names.length];
        setTab(next);
        tabs.current?.querySelector<HTMLElement>(`#training-${next}`)?.focus();
      }}>
        {names.map((name) => (
          <button key={name} type="button" role="tab" id={`training-${name}`} aria-selected={tab === name} aria-controls="training-panel" tabIndex={tab === name ? 0 : -1} className={`min-h-11 border-b-3 px-3 text-sm font-medium whitespace-nowrap ${tab === name ? "border-cobalt text-cobalt-deep" : "border-transparent text-soft hover:text-ink"}`} onClick={() => setTab(name)}>
            {TABS[name]}{name === "queue" && running > 0 && ` (${running})`}{name === "datasets" && state.datasets.length > 0 && ` (${state.datasets.length})`}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="training-panel" aria-labelledby={`training-${tab}`} className="pt-6">
        {tab === "civitai" && <Import state={state} act={act} suggested={creator} />}
        {tab === "local" && <Local state={state} act={act} onProblem={setProblem} onOpen={(id) => {
          setOpened(id);
          setTab("datasets");
        }} />}
        {tab === "datasets" && <Datasets state={state} act={act} opened={opened} onOpen={setOpened} onTrained={() => setTab("progress")} />}
        {tab === "config" && <Configuration state={state} act={act} />}
        {tab === "queue" && <JobQueue state={state} act={act} />}
        {tab === "progress" && <Progress state={state} act={act} />}
        {tab === "loras" && <Finished state={state} act={act} onUse={onUse} onOpenFolder={inBrowser ? null : openFolder} />}
        {tab === "compare" && <Compare state={state} />}
      </div>
    </>
  );
}

function Import({ state, act, suggested }: { state: TrainingState; act: Act; suggested: string }) {
  const [creator, setCreator] = useState(state.creator || suggested);
  const [chosen, setChosen] = useState<ReadonlySet<number>>(new Set());
  const [rights, setRights] = useState(false);
  const usable = state.found.filter(({ blocked }) => !blocked);
  const picked = usable.filter(({ id }) => chosen.has(id));
  return (
    <>
      <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => {
        event.preventDefault();
        void act("discover", { creator });
      }}>
        <label className="text-sm font-semibold">Your Civitai name<input className={`${FIELD} mt-1 font-normal`} value={creator} onChange={({ target }) => setCreator(target.value)} /></label>
        <button type="submit" className="btn btn-main" disabled={!creator.trim() || state.task !== null}>Find my LoRAs</button>
        <p className="basis-full text-sm text-soft">Only reads what is public. Nothing is downloaded yet, and no key is needed.</p>
      </form>
      {state.found.length > 0 && (
        <>
          <p className="mt-6 font-medium">{plural(state.found.length, "model")} by {state.creator}, with {plural(state.found.reduce((sum, { images }) => sum + images, 0), "picture")}.</p>
          <label className="mt-2 flex items-center gap-2 font-medium"><input type="checkbox" className="size-4 accent-cobalt" checked={usable.length > 0 && picked.length === usable.length} onChange={({ target }) => setChosen(new Set(target.checked ? usable.map(({ id }) => id) : []))} />Select all</label>
          <ul aria-label="Found models" className="mt-2 max-h-[28rem] divide-y divide-line overflow-y-auto border-y border-line">
            {state.found.map((model) => (
              <li key={model.id} className="flex items-start gap-3 py-3">
                <input type="checkbox" className="mt-1.5 size-4 accent-cobalt" aria-label={`Select ${model.dataset}`} disabled={model.blocked !== null} checked={chosen.has(model.id) && !model.blocked} onChange={({ target }) => setChosen((now) => {
                  const next = new Set(now);
                  if (target.checked) next.add(model.id);
                  else next.delete(model.id);
                  return next;
                })} />
                <div className="min-w-0">
                  <p className="font-medium">{model.dataset} <span className="text-sm font-normal text-soft">{plural(model.images, "picture")}, {model.versions.map(({ name, baseModel }) => `${name} (${baseModel})`).join(", ")}{model.imported && ". Imported"}</span></p>
                  <p className="line-clamp-2 text-sm text-soft">{model.description}</p>
                  {model.blocked && <p className="text-sm text-clay">{model.blocked}</p>}
                </div>
              </li>
            ))}
          </ul>
          <div className="mt-4"><Rights checked={rights} onChange={setRights} /></div>
          <button type="button" className="btn btn-main mt-3" disabled={picked.length === 0 || !rights} onClick={() => void act("import", { models: picked.map(({ id }) => id), rights })}>Import my Civitai images{picked.length > 0 && ` (${picked.length})`}</button>
          <p className="mt-2 text-sm text-soft">Only pictures that this account posted are downloaded. Posts by other people and explicit pictures are left out.</p>
        </>
      )}
    </>
  );
}

function Local({ state, act, onOpen, onProblem }: { state: TrainingState; act: Act; onOpen: (id: string) => void; onProblem: (problem: string) => void }) {
  const [name, setName] = useState("");
  const [subject, setSubject] = useState("woman");
  const [rights, setRights] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [copied, setCopied] = useState<number | null>(null);
  const add = async () => {
    const existing = state.datasets.find(({ id }) => id === name);
    const id = existing ? name : (await act("create", { name, subject, rights }))?.created;
    if (!id) return;
    const failed: string[] = [];
    for (const [at, file] of files.entries()) {
      setCopied(at);
      const response = await fetch(`/api/training/images?dataset=${id}`, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file }).catch(() => null);
      if (!response?.ok) failed.push(file.name);
    }
    setCopied(null);
    if (failed.length > 0) onProblem(`These couldn’t be added: ${failed.join(", ")}`);
    if (await act("prepare", { datasets: [id] })) onOpen(id);
  };
  return (
    <div className="grid max-w-xl gap-4">
      <p>One dataset is one subject. Never mix different people. 15 to 30 different pictures work best.</p>
      <label className="text-sm font-semibold">Name<input list="known-datasets" className={`${FIELD} mt-1 font-normal`} value={name} onChange={({ target }) => setName(target.value)} /></label>
      <datalist id="known-datasets">{state.datasets.map(({ id }) => <option key={id} value={id} />)}</datalist>
      <label className="text-sm font-semibold">What it shows, in one word<input className={`${FIELD} mt-1 font-normal`} value={subject} onChange={({ target }) => setSubject(target.value)} /></label>
      <label className="btn cursor-pointer justify-self-start">Choose pictures{files.length > 0 && ` (${files.length})`}<input type="file" multiple accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={({ target }) => setFiles([...(target.files ?? [])])} /></label>
      <Rights checked={rights} onChange={setRights} />
      <button type="button" className="btn btn-main justify-self-start" disabled={!name.trim() || files.length === 0 || !rights || copied !== null} onClick={() => void add()}>{copied === null ? "Import local images" : `Copying ${copied + 1} of ${files.length}…`}</button>
      <p className="text-sm text-soft">They are copied to {state.folder}. Your own files stay as they are.</p>
      <button type="button" className="btn justify-self-start" disabled={state.datasets.length === 0} onClick={() => void act("prepare", { datasets: state.datasets.map(({ id }) => id) })}>Scan datasets</button>
    </div>
  );
}

const FIELDS: { key: Exclude<keyof TrainingConfig, "resolution" | "steps">; label: string; step?: number }[] = [
  { key: "rank", label: "Network rank" },
  { key: "alpha", label: "Network alpha" },
  { key: "batch", label: "Batch size" },
  { key: "learningRate", label: "Learning rate", step: 0.00001 },
  { key: "seed", label: "Seed" },
];

function Configuration({ state, act }: { state: TrainingState; act: Act }) {
  const [chosen, setChosen] = useState("");
  const dataset = state.datasets.find(({ id }) => id === chosen) ?? state.datasets[0];
  const { engine, base } = state;
  return (
    <div className="grid gap-6">
      <section>
        <h3 className="font-display text-xl font-semibold">Trainer</h3>
        <p className="mt-1">{state.mac ? (engine.state === "ready" ? "The face finder is installed. High Quality in the LoRA Mixer uses it. Training itself needs an NVIDIA card." : engine.state === "installing" ? `Installing. ${engine.message}` : "The face finder isn’t installed. High Quality in the LoRA Mixer needs it to repaint faces. It downloads about 200 MB into the training folder.") : engine.state === "ready" || engine.state === "off" ? "Kohya’s sd-scripts 0.13.1 is installed on the training drive, with its own Python." : engine.state === "installing" ? `Installing. ${engine.message}` : "The trainer isn’t installed. It needs about 12 GB on the training drive, and nothing else on this computer changes."}</p>
        {(engine.state === "missing" || engine.state === "off") && engine.message && <p className="mt-1 text-clay">{engine.message}</p>}
        {engine.state === "missing" && <button type="button" className="btn btn-main mt-2" disabled={state.free < (state.mac ? 2e9 : 25e9)} onClick={() => void act("install")}>{state.mac ? "Install the face finder" : "Install the trainer"}</button>}
        <p className="mt-2 text-sm break-all text-soft">Base model: {base.path}{base.ready ? "" : ", which isn’t there"}. {fileSize(state.free)} free.</p>
      </section>
      {dataset ? (
        <section>
          <h3 className="font-display text-xl font-semibold">Settings</h3>
          <label className="mt-2 block max-w-xs text-sm font-semibold">Dataset<select className={`${FIELD} mt-1 font-normal`} value={dataset.id} onChange={({ target }) => setChosen(target.value)}>{state.datasets.map(({ id }) => <option key={id}>{id}</option>)}</select></label>
          <ConfigForm key={`${dataset.id}:${JSON.stringify(dataset.config)}`} config={dataset.config} pictures={dataset.summary?.usable ?? null} steps={dataset.plan?.steps ?? null} others={state.datasets.length} onSave={(config) => void act("update", { dataset: dataset.id, config })} onSaveAll={async (config) => {
            for (const { id } of state.datasets) if (!(await act("update", { dataset: id, config }))) break;
          }} />
        </section>
      ) : <p>Settings belong to a dataset. Import one first.</p>}
    </div>
  );
}

function ConfigForm({ config, pictures, steps, others, onSave, onSaveAll }: { config: TrainingConfig; pictures: number | null; steps: number | null; others: number; onSave: (config: TrainingConfig) => void; onSaveAll: (config: TrainingConfig) => void }) {
  const [draft, setDraft] = useState(config);
  return (
    <form onSubmit={(event) => {
      event.preventDefault();
      onSave(draft);
    }}>
      <div className="mt-4 grid max-w-3xl grid-cols-2 gap-3 sm:grid-cols-4">
        <label className="text-sm font-semibold">Resolution<select className={`${FIELD} mt-1 font-normal`} value={draft.resolution} onChange={({ target }) => setDraft({ ...draft, resolution: Number(target.value) })}>{RESOLUTIONS.map((each) => <option key={each}>{each}</option>)}</select></label>
        {FIELDS.map(({ key, label, step }) => <label key={key} className="text-sm font-semibold">{label}<input type="number" required min={CONFIG_LIMITS[key][0]} max={CONFIG_LIMITS[key][1]} step={step ? "any" : 1} className={`${FIELD} mt-1 font-normal invalid:border-clay`} value={Number.isNaN(draft[key]) ? "" : draft[key]} onChange={({ target }) => setDraft({ ...draft, [key]: target.valueAsNumber })} /></label>)}
        <label className="text-sm font-semibold">Steps<input type="number" min={CONFIG_LIMITS.steps[0]} max={CONFIG_LIMITS.steps[1]} placeholder={steps ? `Automatic (${steps})` : "Automatic"} className={`${FIELD} mt-1 font-normal invalid:border-clay`} value={draft.steps ?? ""} onChange={({ target }) => setDraft({ ...draft, steps: target.value === "" ? null : target.valueAsNumber })} /></label>
      </div>
      <p className="mt-3 max-w-3xl text-sm leading-relaxed text-soft">{pictures !== null && `This dataset uses ${plural(pictures, "picture")}. `}Always on: BF16, AdamW 8-bit, gradient checkpointing, cached latents, sizes grouped by proportions, and SafeTensors output. Only the image network is trained, not the text encoders. Saving asks you to approve the dataset again.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="submit" className="btn btn-main">Save settings</button>
        {others > 1 && <button type="button" className="btn" onClick={() => onSaveAll(draft)}>Save for all {others} datasets</button>}
      </div>
    </form>
  );
}
