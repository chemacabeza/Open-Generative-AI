import type { JobInput } from "./jobs";
import type { AppliedLora, LocalModel } from "./models";
import { AUTO_LOOK, configure, NEW_PREFS, requestFor, type Setup, type WomanLora } from "./women";

/** Someone who was chosen for a picture, with the LoRA file that shows her. */
export interface Person {
  /** Her number in Women Studio. Null when she isn't there. */
  id: string | null;
  name: string;
  lora: WomanLora;
}

export interface Automatic {
  input: JobInput;
  setup: Setup;
  /** What to expect, when it isn't obvious. */
  note: string | null;
}

const COUNT = ["", "one", "two", "three", "four", "five", "six", "seven", "eight"];
const PLACE: Record<number, string[]> = { 2: ["on the left", "on the right"], 3: ["on the left", "in the middle", "on the right"] };
/** Several LoRAs add up in one model, and too much of them breaks the picture. */
const TOGETHER = 1.5;

/**
 * Everything a picture of these people needs: the checkpoint, sizes, words and strengths. Null when nobody was chosen
 * or no checkpoint fits. It starts nothing. `extras` are styles and other LoRAs that show nobody.
 */
export function automatic(people: readonly Person[], applied: readonly AppliedLora[], models: readonly LocalModel[], model: string | null = null, extraWords: readonly string[] = []): Automatic | null {
  const [first] = people;
  if (!first) return null;
  const strengthOf = ({ lora }: Person) => applied.find(({ sha256 }) => sha256 === lora.sha256)?.strength ?? lora.strength;
  const several = people.length > 1;
  const base = configure({ loras: [first.lora] }, { ...NEW_PREFS, lora: first.lora.sha256, model, strength: strengthOf(first), ...(several && { ratio: "1:1", look: AUTO_LOOK }) }, models);
  if (!base) return null;
  const sum = people.reduce((all, each) => all + strengthOf(each), 0);
  const factor = several ? Math.min(1, TOGETHER / sum) : 1;
  const loras = applied.map((each) => (people.some(({ lora }) => lora.sha256 === each.sha256) ? { ...each, strength: Math.round(each.strength * factor * 20) / 20 } : each));
  const each = ({ lora }: Person, at: number) => `${PLACE[people.length]?.[at] ?? `${at + 1}.`} ${lora.words.join(", ") || "an adult woman"}`;
  const text = several
    ? `A photorealistic editorial photograph of ${COUNT[people.length] ?? people.length} distinct adult women standing together, ${people.map(each).join("; ")}, distinct facial features, natural expressions, realistic skin texture, authentic body proportions, elegant casual clothing, soft cinematic lighting, natural colors, professional 50mm photography, sharp focus.`
    : base.prompt;
  const prompt = [...extraWords.filter((word) => !text.toLowerCase().includes(word.toLowerCase())), text].join(", ").slice(0, 2000);
  const settings = { ...base.settings, loras, ...(several && { negativePrompt: base.settings.negativePrompt.replace(/duplicate person,? ?/i, "identical twins, ") }) };
  const setup = { ...base, prompt, settings };
  const input = !several && first.id ? requestFor({ id: first.id }, NEW_PREFS, setup) : ({ mode: "local", model: setup.model.id, prompt, aspectRatio: setup.ratio, settings } satisfies JobInput);
  return { input, setup, note: several ? "Several LoRAs work on the whole picture at once, so faces can mix. One woman per picture is the most faithful." : null };
}
