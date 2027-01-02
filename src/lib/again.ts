import type { JobInput, JobView } from "./jobs";
import { PRESETS, type LocalLora, type LocalModel, type ModelInfo } from "./models";

/** Making a picture once more. */

/**
 * The same request again. A scene with several people gets another seed: with the one it had, the engine would
 * make exactly the picture that didn't work.
 */
export const sameAgain = ({ mode, model, prompt, aspectRatio, settings, woman, cloud }: JobView): JobInput =>
  cloud ? { mode, model, prompt, aspectRatio, cloud } : { mode, model, prompt, aspectRatio, settings: settings && ((settings.people?.length ?? 0) > 1 ? { ...settings, seed: null } : settings), woman };

/** The same request with another model, or null when its LoRAs or its size don't go with that one. */
export function againWith(job: JobView, was: ModelInfo | undefined, to: ModelInfo, file: Pick<LocalModel, "available">, known: readonly Pick<LocalLora, "sha256" | "family">[]): JobInput | null {
  const again = sameAgain(job);
  const { settings } = again;
  if (job.mode !== "local" || job.cloud || !settings || settings.edit || !file.available || to.id === job.model) return null;
  const fits = (settings.loras ?? []).every(({ sha256 }) => known.some((lora) => lora.sha256 === sha256 && lora.family === to.family));
  if (!fits || !to.ratios.includes(job.aspectRatio)) return null;
  const kind = to.variant ?? "standard", { steps, guidance, samplers } = PRESETS[kind];
  // Another kind of model needs its own steps, guidance and sampler.
  const differs = !was || (was.variant ?? "standard") !== kind;
  return { ...again, model: to.id, settings: { ...settings, ...(differs && { steps, guidance, sampler: samplers[0] }), ...(settings.mixer && { mixer: { ...settings.mixer, model: to.id, ...(differs && { steps: null, guidance: null, sampler: null }) } }) } };
}
