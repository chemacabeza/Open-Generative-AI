/* eslint-disable @next/next/no-img-element -- the user's own pictures */
import { useEffect, useState } from "react";
import type { CloudTool, CloudValue, CloudValues } from "@/lib/cloud/tools";
import { startingValues } from "@/lib/cloud/tools";
import { isPending, type JobInput, type JobView } from "@/lib/jobs";
import { LOCAL_LIMITS, MAX_PROMPT_LENGTH, sizesFor, type LocalModel } from "@/lib/models";
import { cloudPrompt, cloudRequestOf, cloudToolsFor, hasGuidance, missing, MODE_NAMES, MODES, prepare, requestOf, startWith, VARIATIONS, type Before, type RegenerateMode, type Regeneration } from "@/lib/regenerate";
import { CAMERA, type Extra, type Woman } from "@/lib/women";
import { Setting } from "../CloudForm";
import type { Confirmation } from "../ConfirmDialog";
import { FIELD } from "../library/shared";
import { Dialog } from "../photos/dialogs";
import { ModelSelect } from "./Advanced";
import { imageOf } from "./Stage";
import type { WomenAct } from "./useWomen";

/** Which photograph is regenerated: one of hers, the one that another was made from, or her profile picture. */
export type Source = { job: string } | { of: string } | null;
/** Everything that the window shows. It is kept outside of it, so that a refresh doesn't lose it. */
export interface Session {
  id: string;
  source: Source;
  /** The picture on the stage when the window was opened. */
  onStage: string | null;
  form: Regeneration | null;
  cloud: { tool: string; values: CloudValues } | null;
  /** The last variations that were asked for. Null while the form is open. */
  batch: string | null;
  shown: string | null;
}

interface Props {
  session: Session;
  woman: Woman;
  /** What is known about a photograph, without its shape. */
  beforeOf: (source: Source) => Omit<Before, "ratio">;
  models: readonly LocalModel[];
  extras: readonly Extra[];
  photographs: readonly JobView[];
  busy: boolean;
  /** Why nothing can be made on this computer, or null. */
  cannot: string | null;
  /** Why MuAPI can't be used, or null. */
  liveSetup: string | null;
  /** What the studio said about the last request. */
  said: string | null;
  actFor: (tell: (problem: string | null) => void) => WomenAct;
  onSession: (change: (now: Session) => Session) => void;
  onGenerate: (input: JobInput, times: number) => void;
  onCancel: (job: JobView) => void;
  onRecheck: (job: JobView) => void;
  onConfirm: (request: Confirmation) => void;
  onShow: (id: string) => void;
  onMixer: (() => void) | null;
  onClose: () => void;
}

const field = `${FIELD} mt-1 rounded-xl font-normal`;
const button = "btn rounded-xl px-3";
let known: CloudTool[] | null = null;

export function Regenerate(props: Props) {
  const { session, woman, onClose } = props;
  return (
    <Dialog wide="full" title={session.batch ? `Compare ${woman.name}` : `Regenerate ${woman.name}`} onClose={onClose}>
      {(close) => <div data-carried>{session.batch ? <Compare {...props} batch={session.batch} close={close} /> : <Form {...props} />}</div>}
    </Dialog>
  );
}

function Form({ session, woman, beforeOf, models, extras, busy, cannot, liveSetup, actFor, onSession, onGenerate, onConfirm }: Props) {
  const { source, cloud } = session;
  const [problem, setProblem] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [tools, setTools] = useState(known);
  const name = JSON.stringify(source);
  const [found, setFound] = useState<{ name: string; src: string; ratio: string } | null>(null);
  const picture = found?.name === name ? found : null;
  const { id } = woman;

  useEffect(() => {
    let late = false;
    void actFor(setProblem)("original", { id, ...(JSON.parse(name) as Source) }).then((done) => {
      if (!late && done?.original) setFound({ name, src: `/api/uploads/${done.original.original}`, ratio: `${done.original.width}:${done.original.height}` });
    });
    return () => { late = true; };
  }, [actFor, id, name]);
  const inCloud = cloud !== null;
  useEffect(() => {
    if (!inCloud || known) return;
    void fetch("/api/cloud/tools?kinds=edit").then((response) => (response.ok ? (response.json() as Promise<CloudTool[]>) : Promise.reject())).then((all) => setTools((known = all)), () => setProblem("The list of cloud models couldn’t be read. Close this window and try again."));
  }, [inCloud]);

  const before: Before = { ...beforeOf(source), ratio: picture?.ratio ?? null };
  const form = session.form ?? startWith("improve", before);
  const set = (change: Partial<Regeneration>) => onSession((now) => ({ ...now, form: { ...(now.form ?? form), ...change } }));
  const ready = prepare(woman, form, before, models, extras);
  const setup = ready?.setup;
  const fitting = cloudToolsFor(tools ?? [], form.mode);
  const tool = cloud && (fitting.find((each) => each.id === cloud.tool) ?? fitting.find(({ id }) => id === "edit/nano-banana-edit") ?? fitting[0] ?? null);
  const values = tool && (tool.id === cloud?.tool ? cloud.values : startingValues(tool));
  const setCloud = (next: Session["cloud"]) => onSession((now) => ({ ...now, cloud: next }));
  const why = !picture ? (problem ? null : "Reading the photograph.") : (missing(form) ?? (cloud ? (liveSetup ?? (tool ? null : tools ? "No cloud model fits." : "Reading the list of cloud models.")) : (cannot ?? (ready ? null : "There is no model on this computer that fits her LoRA."))));
  const { ask, about } = MODES[form.mode] as { ask?: { label: string; options: Record<string, { label: string }>; example: string }; about: string };

  const generate = async () => {
    if (preparing || busy || why) return;
    setPreparing(true);
    const done = await actFor(setProblem)("original", { id, ...source, ...(!cloud && setup && { model: setup.model.id, ratio: setup.ratio }) });
    setPreparing(false);
    if (!done?.original) return;
    const batch = crypto.randomUUID();
    const begin = (input: JobInput) => {
      onSession((now) => ({ ...now, form, batch, shown: null }));
      onGenerate(input, form.times);
    };
    if (!cloud) return begin(requestOf(woman, form, before, ready!, done.original, batch));
    const input = cloudRequestOf(woman, form, before, tool!, values!, done.original, batch);
    onConfirm({
      title: "Send her photograph to MuAPI?",
      body: `${tool!.name} runs on MuAPI’s computers. The photograph and the prompt are sent there, and your account is charged for ${form.times === 1 ? "one request" : `${form.times} requests`}. Nothing is charged with Local AI.`,
      action: form.times === 1 ? "Generate (uses credits)" : `Generate ${form.times} (uses credits)`,
      onConfirm: () => void setTimeout(() => begin(input), 60), // after this question has closed, because there may be another one
    });
  };
  const number = (label: string, value: number, [min, max]: readonly [number, number], step: number, save: (value: number | null) => void) => (
    <label className="text-sm font-semibold">
      {label}
      <input key={value} type="number" min={min} max={max} step={step} className={field} defaultValue={value} onBlur={({ target }) => {
        const next = target.valueAsNumber;
        if (next !== value) save(Number.isFinite(next) ? Math.min(max, Math.max(min, step === 1 ? Math.round(next) : next)) : null);
      }} />
    </label>
  );
  const sources: [string, Source][] = [...(session.onStage ? [["The one you were looking at", { job: session.onStage }] as [string, Source]] : []), ...(woman.cover ? [["Her profile picture", null] as [string, Source]] : [])];

  return (
    <form className="mt-4 grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,19rem)_minmax(0,1fr)]" onSubmit={(event) => (event.preventDefault(), void generate())}>
      <div className="grid gap-3 lg:sticky lg:top-0">
        <div className="flex aspect-[3/4] items-center justify-center overflow-hidden rounded-2xl border border-line bg-mat max-lg:max-h-72 max-lg:w-full">
          {picture ? <img src={picture.src} alt={`The photograph of ${woman.name} to regenerate`} className="size-full object-contain" /> : <span className="p-4 text-center text-sm text-soft">{problem ? "No photograph" : "Reading the photograph."}</span>}
        </div>
        {sources.length > 1 && !(source && "of" in source) && (
          <fieldset className="grid gap-1.5 text-sm">
            <legend className="mb-1 font-semibold">Begin with</legend>
            {sources.map(([label, each]) => (
              <label key={label} className="flex items-center gap-2"><input type="radio" name="source" className="size-4 accent-cobalt" checked={JSON.stringify(each) === name} onChange={() => onSession((now) => ({ ...now, source: each }))} />{label}</label>
            ))}
          </fieldset>
        )}
        <p className="text-sm leading-relaxed text-soft">This photograph is never changed. The new ones are saved beside it, and her profile picture stays until you replace it.</p>
      </div>

      <div className="grid min-w-0 grid-cols-1 gap-5">
        <fieldset>
          <legend className="mb-2 font-semibold">What should be new?</legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {MODE_NAMES.map((mode: RegenerateMode) => (
              <label key={mode} className="flex min-h-14 cursor-pointer items-center justify-center rounded-xl border border-edge px-2 py-2 text-center leading-tight font-medium transition hover:border-cobalt has-checked:border-cobalt has-checked:bg-wash has-checked:text-cobalt-deep has-focus-visible:outline-2">
                <input type="radio" name="mode" className="sr-only" checked={form.mode === mode} onChange={() => onSession((now) => ({ ...now, form: startWith(mode, before, now.form ?? form) }))} />
                {MODES[mode].label}
              </label>
            ))}
          </div>
          <p className="mt-2 text-sm text-soft">{about}</p>
        </fieldset>

        {ask && (
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-semibold">{ask.label}
              <select aria-label={ask.label} className={field} value={form.change.trim() ? "" : (form.choice ?? "")} onChange={({ target }) => set({ choice: target.value || null, change: "" })}>
                <option value="" disabled>{form.change.trim() ? "In your own words" : "Choose…"}</option>
                {Object.entries(ask.options).map(([key, { label }]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
            <label className="text-sm font-semibold">Or in your own words<input className={field} maxLength={300} placeholder={`Such as: ${ask.example}`} value={form.change} onChange={({ target }) => set({ change: target.value })} /></label>
          </div>
        )}
        {form.mode === "custom" && <label className="text-sm font-semibold">What should change<textarea rows={3} maxLength={600} className={`${field} block py-2 leading-relaxed`} placeholder="Such as: reading a book by the window, in a red wool sweater" value={form.change} onChange={({ target }) => set({ change: target.value })} /></label>}

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm font-semibold">Positive prompt<textarea rows={6} maxLength={MAX_PROMPT_LENGTH} className={`${field} block py-2 leading-relaxed`} value={form.positive} onChange={({ target }) => set({ positive: target.value })} /></label>
          {(cloud || !setup || setup.negative) && <label className="text-sm font-semibold">Negative prompt<textarea rows={6} maxLength={MAX_PROMPT_LENGTH} className={`${field} block py-2 leading-relaxed`} value={form.negative} onChange={({ target }) => set({ negative: target.value })} /></label>}
        </div>
        <details className="-mt-2 text-sm">
          <summary className="cursor-pointer font-medium text-cobalt">What the model is asked</summary>
          <p className="mt-1 text-soft">{cloud ? "Cloud models read sentences, and don’t know her LoRA." : "Your text, with her trigger words, what is known about her and what should be new."}</p>
          <p className="mt-2 rounded-xl bg-wash p-3 leading-relaxed break-words" data-testid="asked">{cloud ? tool && (cloudPrompt(form, tool) || "This model takes no words.") : ready?.prompt}</p>
          {!cloud && ready?.settings.negativePrompt && <p className="mt-2 rounded-xl bg-wash p-3 leading-relaxed break-words"><strong>Not: </strong>{ready.settings.negativePrompt}</p>}
        </details>

        <details className="rounded-2xl border border-line p-4">
          <summary className="cursor-pointer font-semibold">Advanced Settings</summary>
          <div className="mt-4 grid grid-cols-1 gap-4">
            <label className="text-sm font-semibold">Made with
              <select className={field} value={cloud ? "cloud" : "local"} onChange={({ target }) => setCloud(target.value === "cloud" ? { tool: "", values: {} } : null)}>
                <option value="local">Local AI, on this computer</option>
                <option value="cloud">MuAPI Cloud (uses credits)</option>
              </select>
            </label>
            {cloud ? tool && values && (
              <>
                <label className="text-sm font-semibold">Generation model
                  <select className={field} value={tool.id} onChange={({ target }) => { const next = fitting.find(({ id }) => id === target.value)!; setCloud({ tool: next.id, values: startingValues(next) }); }}>
                    {fitting.map(({ id, name, provider }) => <option key={id} value={id}>{name} · {provider}</option>)}
                  </select>
                  {tool.description && <span className="mt-1 block font-normal text-soft">{tool.description}</span>}
                </label>
                <div className="grid grid-cols-2 gap-3">
                  {tool.fields.filter(({ key }) => key !== "negative_prompt").map((each) => <Setting key={`${tool.id}:${each.key}`} field={each} value={values[each.key]} onChange={(value: CloudValue | undefined) => { const next = { ...values }; if (value === undefined) delete next[each.key]; else next[each.key] = value; setCloud({ tool: tool.id, values: next }); }} />)}
                </div>
              </>
            ) : setup && ready && (
              <>
                <ModelSelect lora={setup.lora !== null} models={setup.models} model={setup.model} chosen={form.model} onChange={(model) => set({ model, ratio: null, steps: null, guidance: null })} />
                {setup.lora ? (
                  <>
                    {woman.loras.length > 1 && <label className="text-sm font-semibold">LoRA file<select className={field} value={setup.lora.sha256} onChange={({ target }) => set({ lora: target.value, strength: null, model: null })}>{woman.loras.map(({ sha256, name }) => <option key={sha256} value={sha256}>{name}</option>)}</select></label>}
                    <label className="text-sm font-semibold">LoRA strength: {setup.strength.toFixed(2)}
                      <input type="range" aria-label="LoRA strength" min={0.05} max={1.5} step={0.05} className="mt-2 block w-full accent-cobalt" value={setup.strength} onChange={({ target }) => set({ strength: target.valueAsNumber })} />
                      <span className="mt-1 block font-normal text-soft">{setup.lora.why}</span>
                    </label>
                  </>
                ) : <p className="text-sm text-soft">She has no LoRA. Her profile and this photograph say how she looks.</p>}
                {ready.can.begin && (
                  <div className="grid gap-2">
                    <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" className="size-4 accent-cobalt" checked={form.begin} onChange={({ target }) => set({ begin: target.checked })} />Begin with this photograph</label>
                    {form.begin ? (
                      <label className="text-sm font-semibold">Denoising strength: {form.denoise.toFixed(2)}
                        <input type="range" aria-label="Denoising strength" min={0.05} max={1} step={0.01} className="mt-2 block w-full accent-cobalt" value={form.denoise} onChange={({ target }) => set({ denoise: target.valueAsNumber })} />
                        <span className="mt-1 block font-normal text-soft">Low stays close to the photograph. High changes more of it.</span>
                      </label>
                    ) : <p className="text-sm text-soft">A completely new picture is made from the words.</p>}
                  </div>
                )}
                {ready.can.face && (
                  <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 size-4 accent-cobalt" checked={form.face} onChange={({ target }) => set({ face: target.checked })} /><span><span className="font-semibold">Take her face from this photograph</span><span className="block text-soft">It is laid into the new one where it fits, and painted into the new light. That keeps her the same person.</span></span></label>
                )}
                <div className="grid grid-cols-2 gap-3">
                  <label className="text-sm font-semibold">Aspect ratio and resolution
                    <select className={field} value={form.ratio ?? ""} onChange={({ target }) => set({ ratio: target.value || null })}>
                      <option value="">As the photograph{form.ratio === null ? `: ${setup.size[0]} × ${setup.size[1]}` : ""}</option>
                      {Object.entries(sizesFor(setup.model.family, setup.model.variant)).map(([ratio, [width, height]]) => <option key={ratio} value={ratio}>{ratio} · {width} × {height}</option>)}
                    </select>
                  </label>
                  <label className="text-sm font-semibold">Camera framing
                    <select className={field} value={form.camera ?? ""} onChange={({ target }) => set({ camera: target.value || null })}>
                      <option value="">As the photograph</option>
                      {Object.entries(CAMERA).map(([key, { label }]) => <option key={key} value={key}>{label}</option>)}
                    </select>
                  </label>
                  {number("Sampling steps", setup.settings.steps, LOCAL_LIMITS.steps, 1, (steps) => set({ steps }))}
                  {hasGuidance(setup.model) && number("Guidance scale", setup.settings.guidance, LOCAL_LIMITS.guidance, 0.5, (guidance) => set({ guidance }))}
                  <label className="text-sm font-semibold">Seed
                    <input type="number" min={0} max={LOCAL_LIMITS.seed[1]} disabled={form.seed === null} placeholder="Random" className={field} value={form.seed ?? ""} onChange={({ target }) => set({ seed: Number.isInteger(target.valueAsNumber) ? Math.min(LOCAL_LIMITS.seed[1], Math.max(0, target.valueAsNumber)) : 0 })} />
                  </label>
                  <label className="flex items-center gap-2 self-end pb-2.5 text-sm font-semibold"><input type="checkbox" className="size-4 accent-cobalt" checked={form.seed === null} onChange={({ target }) => set({ seed: target.checked ? null : Math.floor(Math.random() * LOCAL_LIMITS.seed[1]) })} />Random seed</label>
                </div>
              </>
            )}
          </div>
        </details>

        <div className="flex flex-wrap items-end gap-3">
          <fieldset>
            <legend className="mb-1 text-sm font-semibold">Variations</legend>
            <div className="flex gap-2">
              {VARIATIONS.map((times) => <button key={times} type="button" aria-label={`${times} ${times === 1 ? "variation" : "variations"}`} aria-pressed={form.times === times} className={`btn min-w-12 rounded-xl ${form.times === times ? "border-cobalt bg-wash text-cobalt-deep" : ""}`} onClick={() => set({ times })}>{times}</button>)}
            </div>
          </fieldset>
          <button type="submit" className="btn btn-main min-h-12 flex-1 rounded-xl text-base" disabled={busy || preparing || why !== null || !picture}>{busy || preparing ? "Sending…" : cloud ? "Regenerate (uses credits)" : "Regenerate"}</button>
        </div>
        {problem && <p role="alert" className="rounded-xl border border-clay bg-clay-wash px-4 py-3">{problem}</p>}
        {why && <p className="text-sm text-clay">{why}</p>}
      </div>
    </form>
  );
}

function Compare({ session, batch, woman, photographs, busy, said, actFor, onSession, onCancel, onRecheck, onConfirm, onShow, onMixer, close }: Props & { batch: string; close: () => void }) {
  const [problem, setProblem] = useState<string | null>(null);
  const [replaced, setReplaced] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const mine = photographs.filter(({ woman }) => woman?.regenerated?.batch === batch).toReversed();
  const job = mine.find(({ id }) => id === session.shown) ?? mine.find(({ status }) => status === "completed") ?? mine[0] ?? null;
  const done = job?.status === "completed" ? job : null;
  const about = job?.woman?.regenerated;
  const act = actFor(setProblem);
  const again = () => onSession((now) => ({ ...now, batch: null, ...(!now.form && about && { form: startWith(about.mode, { look: job!.woman!.look, scene: null, ratio: null }) }) }));
  const isProfile = done !== null && (replaced === done.id || woman.portrait?.job === done.id);
  const replace = () => done && onConfirm({
    title: `Replace ${woman.name}’s profile picture?`,
    body: "The new photograph is shown on her card. The one before stays, and Restore Previous Version brings it back.",
    action: "Replace",
    onConfirm: () => void act("cover", { id: woman.id, job: done.id }).then((ok) => ok && setReplaced(done.id)),
  });
  const restore = (version: number) => onConfirm({
    title: "Bring back this profile picture?",
    body: "It is shown on her card again. The one that is there now stays among the earlier ones.",
    action: "Restore",
    onConfirm: () => void act("restore-cover", { id: woman.id, version }).then((ok) => ok && (setReplaced(null), setPicking(false))),
  });

  return (
    <div className="mt-4 grid grid-cols-1 gap-4">
      <div className="grid h-[min(64vh,46rem)] min-h-72 grid-cols-2 gap-3">
        <figure aria-label="Original" className="relative min-h-0 min-w-0 overflow-hidden rounded-2xl border border-line bg-mat">
          {about && <img src={`/api/uploads/${about.original}`} alt={`Original of ${woman.name}`} className="size-full object-contain" />}
          <figcaption className="absolute inset-x-0 top-0 bg-linear-to-b from-black/75 to-transparent px-4 pt-3 pb-8 text-sm font-semibold text-white">Original</figcaption>
        </figure>
        <figure aria-label="Regenerated" className="relative flex min-h-0 min-w-0 items-center justify-center overflow-hidden rounded-2xl border border-line bg-mat">
          {done ? <img key={done.id} src={imageOf(done)} alt={`Regenerated photograph of ${woman.name}`} className="size-full object-contain motion-safe:animate-[appear_.35s_ease-out]" /> : (
            <div className="grid w-[min(22rem,90%)] justify-items-center gap-3 text-center">
              {job && isPending(job.status) ? (
                <>
                  <p className="font-display text-xl font-semibold">{job.status === "processing" ? `Photographing ${woman.name}` : "Waiting for its turn"}</p>
                  <p className="text-sm text-soft">{job.message ?? "It starts by itself."}</p>
                  {job.mode === "local" && job.status !== "submitting" && <button type="button" className={button} onClick={() => onCancel(job)}>Cancel</button>}
                </>
              ) : job ? (
                <>
                  <p className="font-display text-xl font-semibold">{job.status === "cancelled" ? "Canceled" : "This photograph wasn’t made"}</p>
                  <p className="text-sm">{job.message}</p>
                  {job.canRecheck && <button type="button" className={button} onClick={() => onRecheck(job)}>Check again</button>}
                </>
              ) : <p className="text-sm">{busy ? "Sending." : (said ?? "Nothing was started.")}</p>}
            </div>
          )}
          <figcaption className="absolute inset-x-0 top-0 bg-linear-to-b from-black/75 to-transparent px-4 pt-3 pb-8 text-sm font-semibold text-white">Regenerated{about && `: ${MODES[about.mode].label}`}{isProfile && " · Profile picture"}</figcaption>
        </figure>
      </div>
      <p role="status" className="sr-only">{busy ? "Sending." : done ? "The photograph is ready." : (job?.message ?? "")}</p>

      {mine.length > 1 && (
        <ul aria-label="Variations" className="flex gap-2 overflow-x-auto p-1">
          {mine.map((each, at) => (
            <li key={each.id} className="shrink-0">
              <button type="button" aria-label={`Variation ${at + 1}`} aria-current={each.id === job?.id} className={`flex h-24 w-17 items-center justify-center overflow-hidden rounded-xl border-2 bg-mat text-soft ${each.id === job?.id ? "border-cobalt" : "border-transparent hover:border-edge"} ${isPending(each.status) ? "motif motif-working" : ""}`} onClick={() => onSession((now) => ({ ...now, shown: each.id }))}>
                {each.status === "completed" ? <img src={imageOf(each)} alt="" className="size-full object-cover object-top" /> : isPending(each.status) ? "" : "×"}
              </button>
            </li>
          ))}
        </ul>
      )}
      {problem && <p role="alert" className="rounded-xl border border-clay bg-clay-wash px-4 py-3">{problem}</p>}

      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} onClick={close}>Keep Original</button>
        <button type="button" className={`${button} ${done && !isProfile ? "btn-main" : ""}`} disabled={!done || isProfile} onClick={replace}>{isProfile ? "Is her profile picture" : "Replace Profile Image"}</button>
        <button type="button" className={button} disabled={!done} aria-pressed={done?.saved ?? false} onClick={() => done && void act("gallery", { id: woman.id, job: done.id, on: !done.saved }).then((ok) => ok && onShow(done.id))}>{done?.saved ? "♥ Saved to Gallery" : "Save to Gallery"}</button>
        {done ? <a className={button} href={`${imageOf(done)}?download`} download>Download Image</a> : <button type="button" className={button} disabled>Download Image</button>}
        <button type="button" className={button} disabled={busy} onClick={again}>Regenerate Again</button>
        <button type="button" className={button} disabled={woman.earlier.length === 0} aria-expanded={picking} onClick={() => (woman.earlier.length === 1 ? restore(woman.earlier[0].id) : setPicking(!picking))}>Restore Previous Version</button>
        {onMixer && <button type="button" className={button} onClick={() => (close(), onMixer())}>Open in LoRA Mixer</button>}
      </div>
      {picking && woman.earlier.length > 0 && (
        <ul aria-label="Earlier profile pictures" className="flex gap-3 overflow-x-auto p-1">
          {woman.earlier.map(({ id, at, picture }) => (
            <li key={id} className="w-24 shrink-0">
              <button type="button" aria-label={`Restore the profile picture from before ${new Date(at).toLocaleString("en")}`} className="block w-full overflow-hidden rounded-xl border border-line hover:border-cobalt" onClick={() => restore(id)}>
                {picture ? <img src={picture} alt="" className="aspect-[3/4] w-full object-cover object-top" /> : <span className="flex aspect-[3/4] items-center justify-center text-sm text-soft">Published</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-sm leading-relaxed text-soft">Every new photograph is already kept in the history with its settings, and the original is untouched. Save to Gallery marks the ones you like best.</p>
    </div>
  );
}
