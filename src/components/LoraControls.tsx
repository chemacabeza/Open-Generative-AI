import { LoraPicture } from "./LoraPicture";
import { FAMILY_LABEL, LORA_LIMITS, type AppliedLora, type CatalogView, type Family, type LocalLora } from "@/lib/models";

/** Why this adapter can't be used now, or null. */
export function loraProblem(lora: AppliedLora, known: readonly LocalLora[], family: Family | undefined) {
  const file = known.find(({ sha256 }) => sha256 === lora.sha256);
  if (!file && known.some(({ name }) => name === lora.name)) return "Its file was replaced: the one with this name now has different content. Remove this one, and add the new file if you want it.";
  if (!file) return "Its file is missing from this computer. Put it back, or remove it.";
  if (family && file.family !== family) return `It is made for ${FAMILY_LABEL[file.family]}, not ${FAMILY_LABEL[family]}.`;
  return null;
}

interface Props {
  loras: readonly AppliedLora[];
  known: readonly LocalLora[];
  catalog: CatalogView | null;
  family: Family | undefined;
  onChange: (loras: AppliedLora[]) => void;
  onInsert?: (words: string[]) => void;
}

/** Each LoRA with its strength, and what is wrong with it. */
export function LoraList({ loras, known, catalog, family, onChange, onInsert }: Props) {
  const [low, high] = LORA_LIMITS.strength;
  const change = (at: number, next: Partial<AppliedLora>) => onChange(loras.map((lora, index) => (index === at ? { ...lora, ...next } : lora)));
  return (
    <ul className="grid grid-cols-1 gap-3">
      {loras.map((lora, index) => {
        const enabled = lora.enabled !== false;
        const file = known.find(({ sha256 }) => sha256 === lora.sha256);
        const problem = loraProblem(lora, known, family);
        const published = catalog?.models.find(({ id }) => id === lora.modelId)?.versions.find(({ id }) => id === lora.versionId)?.words ?? [];
        const words = published.length > 0 ? published : (file?.words ?? []);
        const title = [lora.name, lora.versionName].filter(Boolean).join(" ");
        return (
          <li key={lora.sha256} aria-label={title} className="flex gap-3 rounded-tile border border-line bg-card p-3">
            <LoraPicture lora={{ sha256: lora.sha256, preview: file?.preview ?? false }} className={`h-20 w-15 shrink-0 rounded-md ${enabled ? "" : "opacity-40"}`} />
            <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <label className="flex min-w-0 items-center gap-2 font-medium">
                <input type="checkbox" className="size-4 shrink-0 accent-cobalt" checked={enabled} aria-label={`Enable ${title}`} onChange={({ target }) => change(index, { enabled: target.checked })} />
                <span className="break-words">{title}</span>
              </label>
              <button type="button" className="shrink-0 text-sm font-medium text-cobalt underline underline-offset-4" aria-label={`Remove ${title}`} onClick={() => onChange(loras.filter((_, at) => at !== index))}>
                Remove
              </button>
            </div>
            {problem && <p className="mt-1 text-sm font-medium text-clay">{problem}</p>}
            <div className="mt-2 flex items-center gap-2 text-sm">
              <input
                type="range"
                className="min-w-0 flex-1 accent-cobalt"
                aria-label={`Strength of ${title}`}
                min={low}
                max={high}
                step={LORA_LIMITS.step}
                value={lora.strength}
                disabled={!enabled}
                onChange={({ target }) => change(index, { strength: Number(target.value) })}
              />
              <output className="w-9 text-right tabular-nums">{lora.strength.toFixed(2)}</output>
              <button type="button" className="font-medium text-cobalt underline underline-offset-4" aria-label={`Reset ${title}`} onClick={() => change(index, { strength: 0.8 })}>
                Reset
              </button>
            </div>
            {onInsert && words.length > 0 && (
              <button type="button" className="mt-1 text-sm font-medium text-cobalt underline underline-offset-4" onClick={() => onInsert(words)}>
                Insert trigger words: {words.join(", ")}
              </button>
            )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function LoraControls({ onAdd, onLibrary, ...props }: Props & { onAdd: () => void; onLibrary: () => void }) {
  const full = props.loras.length >= LORA_LIMITS.count;
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-semibold">LoRAs</legend>
      <LoraList {...props} />
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" className="btn" onClick={onAdd}>Add LoRAs…</button>
        <button type="button" className="btn" onClick={onLibrary}>Manage LoRAs…</button>
      </div>
      {full && <p className="mt-1 text-sm text-soft">Up to {LORA_LIMITS.count} at a time.</p>}
    </fieldset>
  );
}
