import { FAMILY_LABEL, LOCAL_LIMITS, MAX_PROMPT_LENGTH, PRESETS, sizesFor, type LocalModel } from "@/lib/models";
import { QUALITIES, triggersOf, type Quality, type Setup, type Woman, type WomanPrefs } from "@/lib/women";
import { LocalStatus } from "../LocalStatus";
import { FIELD } from "../library/shared";

const FROM = { trained: "trained here", published: "published", added: "added" } as const;
const field = `${FIELD} mt-1 rounded-xl font-normal`;

/** Everything technical. It is all filled in already, and nothing here has to be opened. */
export function Advanced({ woman, prefs, setup, device, working, onChange }: { woman: Woman; prefs: WomanPrefs; setup: Setup; device: string; working: boolean; onChange: (change: Partial<WomanPrefs>) => void }) {
  const { model, lora, settings } = setup;
  const preset = PRESETS[model.variant];
  const number = (label: string, value: number, [min, max]: readonly [number, number], step: number, save: (value: number | null) => void) => (
    <label className="text-sm font-semibold">
      {label}
      <input key={value} type="number" min={min} max={max} step={step} className={field} defaultValue={value} onBlur={({ target }) => {
        const next = target.valueAsNumber;
        if (next !== value) save(Number.isFinite(next) ? Math.min(max, Math.max(min, step === 1 ? Math.round(next) : next)) : null);
      }} />
    </label>
  );
  const lost = prefs.prompt !== null && triggersOf(lora).some((word) => !prefs.prompt!.includes(word));
  return (
    <details className="rounded-2xl border border-line bg-card p-4">
      <summary className="cursor-pointer font-semibold">Advanced Settings</summary>
      <div className="mt-4 grid grid-cols-1 gap-4">
        <label className="text-sm font-semibold">
          Prompt
          <textarea aria-label="Prompt" rows={7} maxLength={MAX_PROMPT_LENGTH} className={`${field} block py-2 leading-relaxed`} value={prefs.prompt ?? setup.automatic} onChange={({ target }) => onChange({ prompt: target.value || null })} />
        </label>
        {prefs.prompt !== null && (
          <div className="-mt-2 flex flex-wrap items-center gap-2 text-sm">
            <span className="text-soft">Your own text. Other choices are still worked into it.</span>
            <button type="button" className="btn rounded-xl" onClick={() => onChange({ prompt: null })}>Use the automatic prompt</button>
          </div>
        )}
        {lost && (
          <p className="-mt-2 text-sm">
            Your text doesn’t contain her trigger words.{" "}
            <button type="button" className="font-medium text-cobalt underline underline-offset-4" onClick={() => onChange({ prompt: `${lora.words.join(", ")}, ${prefs.prompt}` })}>Add “{lora.words.join(", ")}”</button>
          </p>
        )}
        <p className="-mt-2 text-sm text-soft">{triggersOf(lora).length > 0 ? `Trigger words: ${triggersOf(lora).join(", ")}` : "No trigger words are published for this LoRA, so none are used."}{lora.hair ? `. From her photographs: ${lora.hair}` : ""}</p>
        {setup.negative && (
          <label className="text-sm font-semibold">
            Things to avoid
            <textarea aria-label="Things to avoid" rows={4} maxLength={MAX_PROMPT_LENGTH} className={`${field} block py-2 leading-relaxed`} value={settings.negativePrompt} onChange={({ target }) => onChange({ negative: target.value })} />
          </label>
        )}
        <label className="text-sm font-semibold">
          LoRA file
          <select aria-label="LoRA file" className={field} value={lora.sha256} onChange={({ target }) => onChange({ lora: target.value === woman.loras[0].sha256 ? null : target.value, strength: null, model: null })}>
            {woman.loras.map((each, at) => <option key={each.sha256} value={each.sha256}>{each.name}, {FROM[each.origin]}{at === 0 ? " (automatic)" : ""}</option>)}
          </select>
        </label>
        <label className="text-sm font-semibold">
          LoRA strength: {setup.strength.toFixed(2)}
          <input type="range" min={0.05} max={1.5} step={0.05} className="mt-2 block w-full accent-cobalt" value={setup.strength} onChange={({ target }) => onChange({ strength: target.valueAsNumber })} />
          <span className="mt-1 block font-normal text-soft">{lora.why}</span>
        </label>
        <ModelSelect models={setup.models} model={model} chosen={prefs.model} onChange={(id) => onChange({ model: id, ratio: null, steps: null, guidance: null, sampler: null })} />
        <div className="grid grid-cols-2 gap-3">
          <label className="text-sm font-semibold">
            Size
            <select aria-label="Size" className={field} value={setup.ratio} onChange={({ target }) => onChange({ ratio: target.value })}>
              {Object.entries(sizesFor(model.family, model.variant)).map(([ratio, [width, height]]) => <option key={ratio} value={ratio}>{width} × {height} ({ratio})</option>)}
            </select>
          </label>
          <label className="text-sm font-semibold">
            Quality
            <select aria-label="Quality" className={field} disabled={model.variant !== "standard"} value={prefs.quality} onChange={({ target }) => onChange({ quality: target.value as Quality, steps: null })}>
              {Object.entries(QUALITIES).map(([id, { label }]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          {number("Steps", settings.steps, LOCAL_LIMITS.steps, 1, (steps) => onChange({ steps }))}
          {number("Guidance (CFG)", settings.guidance, LOCAL_LIMITS.guidance, 0.5, (guidance) => onChange({ guidance }))}
          <label className="text-sm font-semibold">
            Sampler
            <select aria-label="Sampler" className={field} value={settings.sampler} onChange={({ target }) => onChange({ sampler: target.value })}>
              {preset.samplers.map((name) => <option key={name}>{name}</option>)}
            </select>
          </label>
          <label className="text-sm font-semibold">
            Seed
            <input type="number" min={0} max={LOCAL_LIMITS.seed[1]} placeholder="Random" className={field} value={prefs.seed ?? ""} onChange={({ target }) => onChange({ seed: Number.isInteger(target.valueAsNumber) ? Math.min(LOCAL_LIMITS.seed[1], Math.max(0, target.valueAsNumber)) : null })} />
          </label>
        </div>
        <p className="text-sm text-soft">Provider: Local AI, never a paid service. Scheduler: {preset.scheduler ?? "the engine’s own for this sampler"}.</p>
        <LocalStatus model={model} device={device} working={working} />
      </div>
    </details>
  );
}

export function ModelSelect({ models, model, chosen, onChange }: { models: readonly LocalModel[]; model: LocalModel; chosen: string | null; onChange: (id: string | null) => void }) {
  return (
    <label className="text-sm font-semibold">
      Base model
      <select aria-label="Base model" className={field} value={models.some(({ id }) => id === chosen) ? chosen! : ""} onChange={({ target }) => onChange(target.value || null)}>
        <option value="">Automatic: {models[0]?.name ?? model.name}</option>
        {models.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select>
      <span className="mt-1 block font-normal text-soft">Only {FAMILY_LABEL[model.family]} models are listed, because her LoRA needs one.</span>
    </label>
  );
}
