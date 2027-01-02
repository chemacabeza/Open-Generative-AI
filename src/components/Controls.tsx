import type { JobInput } from "@/lib/jobs";
import { EXAMPLE_PROMPT, findModel, LOCAL_LIMITS, MAX_PROMPT_LENGTH, MODE_LABEL, modelsFor, PRESETS, settingsFor, type CatalogView, type LocalLora, type LocalModel, type LocalSettings, type Mode, type ModelInfo, type Variant } from "@/lib/models";
import { LocalStatus } from "./LocalStatus";
import { LoraControls, loraProblem } from "./LoraControls";
import { Count } from "./LocalEditor";
import { Presets } from "./Presets";
import { PromptTools } from "./PromptTools";

interface Props {
  input: JobInput;
  /** How to turn on Live mode, or null when it is ready. */
  liveSetup: string | null;
  models: readonly ModelInfo[];
  /** Where local models run, or null when this version has no engine. */
  device: string | null;
  /** The chosen local model. */
  local: LocalModel | undefined;
  /** The local model that was chosen last, for when Local AI is turned on again. */
  usual: string | undefined;
  /** Models whose file isn't where it was. */
  lost: ReadonlySet<string>;
  /** A local image is being made. */
  working: boolean;
  /** Adapters on this computer. */
  known: readonly LocalLora[];
  catalog: CatalogView | null;
  onLibrary: (tab: "installed" | "loras") => void;
  /** Shows the LoRAs to choose from, by their pictures. */
  onLoras: () => void;
  busy: boolean;
  promptError: string | null;
  onChange: (input: JobInput) => void;
  /** How many to make at once, for what costs nothing. */
  count: number;
  onCount: (count: number) => void;
  onGenerate: () => void;
}

export function Controls({ input, liveSetup, models: known, known: files, catalog, device, local, usual, lost, working, onLoras, onLibrary, busy, promptError, count, onCount, onChange, onGenerate }: Props) {
  const models = modelsFor(input.mode, known);
  const chosen = findModel(input.model, known);
  const ratios = chosen?.ratios ?? [];
  const size = chosen?.sizes?.[input.aspectRatio];
  const modes: Mode[] = device === null ? ["demo", "live"] : ["demo", "local", "live"];

  const chooseModel = (mode: Mode, model = "") => {
    const supported = findModel(model, known)?.ratios ?? [];
    const aspectRatio = supported.length === 0 || supported.includes(input.aspectRatio) ? input.aspectRatio : supported[0];
    onChange({ ...input, mode, model, aspectRatio, settings: mode === "local" ? adjust(input.settings, chosen?.variant, findModel(model, known)?.variant) : undefined });
  };

  const loras = input.settings?.loras ?? [];
  const gone = input.mode === "local" && lost.has(input.model);
  const blocked = loras.some((lora) => lora.enabled !== false && loraProblem(lora, files, chosen?.family) !== null);

  /** Adds each word once, and changes nothing else. */
  const insert = (words: string[]) => {
    const missing = words.filter((word) => !input.prompt.toLowerCase().includes(word.toLowerCase()));
    if (missing.length > 0) onChange({ ...input, prompt: [input.prompt.trimEnd(), ...missing].filter(Boolean).join(", ") });
  };

  return (
    <form
      aria-label="Image settings"
      className="flex flex-col gap-5"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        onGenerate();
      }}
    >
      <div>
        <div className="flex items-baseline justify-between gap-3">
          <label htmlFor="prompt" className="font-display text-lg font-semibold">
            Prompt
          </label>
          <button
            type="button"
            className="py-1 text-sm font-medium text-cobalt underline underline-offset-4"
            onClick={() => onChange({ ...input, prompt: EXAMPLE_PROMPT })}
          >
            Try an example
          </button>
        </div>
        <textarea
          id="prompt"
          rows={5}
          maxLength={MAX_PROMPT_LENGTH}
          value={input.prompt}
          placeholder="Describe the image you want"
          aria-invalid={promptError !== null}
          aria-describedby={promptError ? "prompt-error" : undefined}
          className="mt-1 block max-h-72 min-h-32 w-full resize-y rounded-tile border border-edge bg-card p-3 leading-relaxed placeholder:text-soft aria-invalid:border-clay"
          onChange={(event) => onChange({ ...input, prompt: event.target.value })}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              onGenerate();
            }
          }}
        />
        {promptError && (
          <p id="prompt-error" role="alert" className="mt-1.5 text-sm font-medium text-clay">
            {promptError}
          </p>
        )}
      </div>

      <PromptTools prompt={input.prompt} onChange={(prompt) => onChange({ ...input, prompt })} />

      <fieldset>
        <legend className="mb-1.5 text-sm font-semibold">Mode</legend>
        <div className="grid auto-cols-fr grid-flow-col gap-2">
          {modes.map((mode) => (
            <label key={mode} className="choice">
              <input
                type="radio"
                name="mode"
                className="sr-only"
                checked={input.mode === mode}
                disabled={mode === "live" && liveSetup !== null}
                onChange={() => chooseModel(mode, (mode === "local" ? usual : undefined) ?? modelsFor(mode, known)[0]?.id)}
              />
              {MODE_LABEL[mode]}
            </label>
          ))}
        </div>
        <p className="mt-1.5 text-sm text-soft">
          {input.mode === "live"
            ? "Your prompt is sent to MuAPI, and each image uses your MuAPI credits."
            : input.mode === "local"
              ? `Made on this computer (${device}). Nothing is sent anywhere.`
              : "Free artwork drawn by this app. It isn’t AI."}
          {input.mode === "demo" && liveSetup && ` ${liveSetup}`}
        </p>
      </fieldset>

      {input.mode === "local" && models.length === 0 && (
        <div className="rounded-tile border border-line bg-card p-4">
          <p className="leading-relaxed">Local AI needs a model file. The Model Library can find ones you already have, or download one.</p>
          <button type="button" className="btn mt-3" onClick={() => onLibrary("installed")}>
            Open Model Library
          </button>
        </div>
      )}

      {(models.length > 1 || (input.mode === "local" && models.length > 0)) && (
        <div>
          <div className="mb-1.5 flex items-baseline justify-between gap-3">
            <label htmlFor="model" className="text-sm font-semibold">
              Model
            </label>
            {input.mode === "local" && (
              <button type="button" className="text-sm font-medium text-cobalt underline underline-offset-4" onClick={() => onLibrary("installed")}>
                Model Library
              </button>
            )}
          </div>
          <select
            id="model"
            value={input.model}
            className="min-h-10 w-full rounded-tile border border-edge bg-card px-3"
            onChange={(event) => chooseModel(input.mode, event.target.value)}
          >
            {models.map((model) => (
              <option key={model.id} value={model.id} disabled={lost.has(model.id)}>
                {model.label}{lost.has(model.id) && " (file missing)"}
              </option>
            ))}
          </select>
        </div>
      )}

      {input.mode === "local" && device !== null && models.length > 0 && <LocalStatus model={local} device={device} working={working} />}

      <fieldset className={ratios.length === 0 ? "hidden" : undefined}>
        <legend className="mb-1.5 text-sm font-semibold">Aspect ratio</legend>
        <div className="grid grid-cols-4 gap-2">
          {ratios.map((ratio) => (
            <label key={ratio} className="choice">
              <input
                type="radio"
                name="ratio"
                className="sr-only"
                checked={input.aspectRatio === ratio}
                onChange={() => onChange({ ...input, aspectRatio: ratio })}
              />
              <RatioShape ratio={ratio} />
              {ratio}
            </label>
          ))}
        </div>
        {size && (
          <p className="mt-1.5 text-sm text-soft">
            {size[0]} × {size[1]} pixels
          </p>
        )}
      </fieldset>

      {input.settings && chosen && (
        <LoraControls
          loras={loras}
          known={files}
          catalog={catalog}
          family={chosen.family}
          onChange={(next) => onChange({ ...input, settings: { ...input.settings!, loras: next } })}
          onInsert={insert}
          onAdd={onLoras} onLibrary={() => onLibrary("loras")}
        />
      )}

      {input.settings && chosen && <LocalControls variant={chosen.variant ?? "standard"} settings={input.settings} onChange={(settings) => onChange({ ...input, settings })} />}

      <Presets kind="image" value={input} onUse={(saved) => {
        const next = saved as JobInput;
        const mode = next.mode === "live" && liveSetup !== null ? "demo" : next.mode;
        const model = findModel(next.model, known);
        if (model?.mode === mode && modes.includes(mode)) onChange({ ...next });
        else onChange({ ...input, prompt: next.prompt }); // that model isn't here
      }} />
      {input.mode !== "live" && <Count value={count} onChange={onCount} />}

      {/* Fixed to the bottom of the screen on phones, so it is always within reach. */}
      <div className="fixed inset-x-0 bottom-0 z-10 border-t border-line bg-paper p-3 lg:static lg:border-0 lg:p-0">
        {gone && <p className="mb-2 text-sm font-medium text-clay">The file of this model is missing or has changed. Choose another model.</p>}
        {blocked && <p className="mb-2 text-sm font-medium text-clay">Turn off or remove the LoRA that can’t be used.</p>}
        <button type="submit" disabled={busy || !chosen || gone || blocked} className="btn btn-main min-h-12 w-full text-base">
          {busy ? "Sending…" : input.mode === "live" ? "Generate (uses credits)" : count > 1 ? `Generate ${count}` : "Generate"}
        </button>
      </div>
    </form>
  );
}

/** Another kind of model needs its own steps, guidance and sampler. The rest stays. */
export const adjust = (settings: LocalSettings | undefined, from: Variant | undefined, to: Variant = "standard"): LocalSettings =>
  settings && (from ?? "standard") === to ? settings : { ...settingsFor(to), ...(settings && { negativePrompt: settings.negativePrompt, seed: settings.seed, loras: settings.loras }) };

export function LocalControls({ variant, settings, onChange }: { variant: Variant; settings: LocalSettings; onChange: (settings: LocalSettings) => void }) {
  const { samplers, negative } = PRESETS[variant];
  const field = "mt-1 min-h-10 w-full rounded-tile border border-edge bg-card px-3 placeholder:text-soft invalid:border-clay";
  const number = (name: "steps" | "guidance" | "seed", label: string, step: number, placeholder?: string) => (
    <label className="text-sm font-semibold">
      {label}
      <input
        type="number"
        className={`${field} font-normal`}
        min={LOCAL_LIMITS[name][0]}
        max={LOCAL_LIMITS[name][1]}
        step={step}
        placeholder={placeholder}
        value={Number.isNaN(settings[name]) ? "" : (settings[name] ?? "")}
        onChange={({ target }) => onChange({ ...settings, [name]: target.value === "" ? (name === "seed" ? null : NaN) : Number(target.value) })}
      />
    </label>
  );
  return (
    <details>
      <summary className="cursor-pointer text-sm font-semibold">More settings</summary>
      <div className="mt-3 grid grid-cols-2 gap-3">
        {number("steps", "Steps", 1)}
        {number("guidance", "Guidance", 0.5)}
        {number("seed", "Seed", 1, "Random")}
        <label className="text-sm font-semibold">
          Sampler
          <select className={`${field} font-normal`} value={settings.sampler ?? samplers[0]} onChange={({ target }) => onChange({ ...settings, sampler: target.value })}>
            {samplers.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
        {negative && <label className="col-span-2 text-sm font-semibold">
          Avoid
          <textarea
            rows={2}
            maxLength={MAX_PROMPT_LENGTH}
            className={`${field} block py-2 font-normal`}
            placeholder="Things you don’t want to see"
            value={settings.negativePrompt}
            onChange={({ target }) => onChange({ ...settings, negativePrompt: target.value })}
          />
        </label>}
      </div>
    </details>
  );
}

function RatioShape({ ratio }: { ratio: string }) {
  const [w, h] = ratio.split(":").map(Number);
  const scale = 13 / Math.max(w, h);
  return <span aria-hidden className="border-[1.5px] border-current" style={{ width: w * scale, height: h * scale }} />;
}
