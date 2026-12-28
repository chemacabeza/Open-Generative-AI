import type { JobInput, JobView } from "./jobs";
import { LORA_LIMITS, MAX_PROMPT_LENGTH, PRESETS, settingsFor, sizesFor, type AppliedLora, type Family, type LocalModel, type LocalSettings, type MixPerson } from "./models";
import { BACKGROUND, DEFAULT_NEGATIVE, DEFAULT_STRENGTH, EXPRESSION, LIGHTING, modelsForLora, POSE, QUALITIES, triggersOf, type Woman, type WomanLora } from "./women";

/** The LoRA Mixer: everything between "these people, this scene" and a complete request for the local engine. Shared by the page and the server. */

interface Option {
  label: string;
  text: string;
}
const options = <K extends string>(all: Record<K, [label: string, text: string]>) =>
  Object.fromEntries((Object.entries(all) as [K, [string, string]][]).map(([key, [label, text]]) => [key, { label, text }])) as Record<K, Option>;

// ---------- What can be chosen ----------

export const OUTFITS = options({
  suit: ["Business suit", "an elegant tailored business suit"],
  evening: ["Elegant evening dress", "an elegant long evening dress"],
  jeans: ["Casual jeans and shirt", "blue jeans and a light shirt"],
  summer: ["Summer dress", "a light summer dress"],
  winter: ["Winter coat", "a warm wool winter coat and a scarf"],
  sport: ["Sportswear", "modern sportswear"],
  flamenca: ["Traditional Spanish dress", "a traditional Andalusian flamenco dress with ruffles"],
  wedding: ["Wedding dress", "a white wedding dress with fine lace"],
  street: ["Casual streetwear", "casual urban streetwear with a jacket"],
  formal: ["Formal clothing", "formal clothing, a blouse and tailored trousers"],
});
export const HAIRSTYLES = options({
  loose: ["Long and loose", "long loose hair"],
  waves: ["Soft waves", "soft wavy hair"],
  straight: ["Straight", "sleek straight hair"],
  ponytail: ["Ponytail", "hair in a ponytail"],
  bun: ["Bun", "hair in an elegant bun"],
  braid: ["Braid", "braided hair"],
});
export { BACKGROUND as BACKGROUNDS, EXPRESSION as EXPRESSIONS, LIGHTING as LIGHTS, POSE as POSES };

export interface SceneCard {
  label: string;
  /** What they do there, for one person and for several. */
  alone: string;
  together: string;
  place: string;
  details: string;
  light: string;
  /** Clothes that suit it, one after the other for each person. */
  outfits: readonly string[];
  photo: PhotoId;
}

const PHOTOS = {
  photorealistic: { label: "Photorealistic", lead: "A photorealistic photograph", text: "true-to-life colors, fine natural detail, professional full-frame photography, 50mm lens" },
  cinematic: { label: "Cinematic", lead: "A cinematic film still", text: "cinematic color grading, dramatic composition, shallow depth of field, subtle film grain" },
  dslr: { label: "Professional DSLR", lead: "A professional DSLR photograph", text: "professional full-frame DSLR photography, 50mm lens, sharp focus, natural colors" },
  fashion: { label: "Fashion editorial", lead: "A high-end fashion editorial photograph", text: "fashion magazine styling, confident composition, crisp detail, 85mm lens" },
  studio: { label: "Studio portrait", lead: "A professional studio portrait", text: "softbox lighting, seamless backdrop, crisp detail, 85mm lens", light: "professional studio softbox lighting" },
  daylight: { label: "Natural daylight", lead: "A natural light photograph", text: "clean natural colors, realistic soft shadows, 50mm lens", light: "natural daylight" },
  golden: { label: "Golden hour", lead: "A golden hour photograph", text: "warm natural colors, glowing backlight, 50mm lens", light: "warm golden hour sunlight" },
  mono: { label: "Black and white", lead: "A black and white photograph", text: "monochrome, rich tonal contrast, timeless editorial photography", negative: "color, sepia" },
  vintage: { label: "Vintage photography", lead: "A vintage 1970s photograph", text: "analog film, faded warm colors, soft grain, 35mm film camera" },
  luxury: { label: "Luxury magazine", lead: "A luxury magazine cover photograph", text: "refined luxury styling, polished light, exceptional detail, 85mm lens" },
  full: { label: "Full-body photograph", lead: "A full-body photograph, head to toe,", text: "whole figures in frame, 35mm lens, professional photography", negative: "cropped head, cropped feet" },
  close: { label: "Close-up portrait", lead: "A close-up portrait photograph", text: "faces fill the frame, shallow depth of field, 85mm lens, detailed eyes" },
} as const satisfies Record<string, { label: string; lead: string; text: string; light?: string; negative?: string }>;
export type PhotoId = keyof typeof PHOTOS;
export const PHOTOGRAPHY: Record<PhotoId, { label: string; lead: string; text: string; light?: string; negative?: string }> = PHOTOS;

const GREY = "an elegant light grey business suit", BLACK = "a sophisticated black business suit";
export const SCENES = {
  business: { label: "Professional business portrait", alone: "standing confidently", together: "standing side by side", place: "in a bright modern office lobby", details: "glass walls, clean architecture, softly blurred background", light: "soft window light", outfits: [GREY, BLACK, "a navy blue business suit"], photo: "dslr" },
  friends: { label: "Two friends together", alone: "smiling at the camera", together: "standing close together, smiling like good friends", place: "in a lively old town", details: "small cafés, warm facades, softly blurred background", light: "natural daylight", outfits: ["a cream knitted sweater and blue jeans", "a dark green blouse and black jeans"], photo: "photorealistic" },
  seville: { label: "Walking through Seville", alone: "walking towards the camera", together: "walking side by side towards the camera", place: "through an old street of Seville, Spain", details: "whitewashed houses, orange trees, iron balconies with flowers", light: "warm Mediterranean sunlight", outfits: ["a light blue summer dress", "a white blouse and beige trousers"], photo: "photorealistic" },
  plaza: { label: "Plaza de España", alone: "standing", together: "standing together", place: "at Plaza de España in Seville", details: "beautiful Andalusian architecture, ceramic tiles, canal reflections", light: "warm golden hour sunlight", outfits: ["an elegant blue dress", "a white summer dress"], photo: "photorealistic" },
  triana: { label: "Triana at sunset", alone: "leaning on a railing", together: "standing side by side at a railing", place: "by the river in Triana, Seville", details: "the Triana bridge and colorful houses across the Guadalquivir", light: "colorful sunset light", outfits: ["a red summer dress", "a white linen dress"], photo: "golden" },
  restaurant: { label: "Luxury restaurant", alone: "sitting at a table", together: "sitting side by side at a table", place: "in a luxury restaurant", details: "candles, crystal glasses, elegant interior", light: "warm ambient light", outfits: ["a black evening dress", "a burgundy evening dress"], photo: "luxury" },
  beach: { label: "Beach at sunset", alone: "standing barefoot", together: "standing side by side barefoot", place: "on a wide sandy beach", details: "gentle waves, open sea and horizon", light: "warm sunset light", outfits: ["a white summer dress", "a light blue summer dress"], photo: "golden" },
  office: { label: "Modern office", alone: "standing at a desk", together: "standing side by side at a desk", place: "in a modern office", details: "large windows, plants, city view", light: "natural daylight", outfits: ["a white blouse and grey trousers", "a dark blue blazer"], photo: "dslr" },
  rooftop: { label: "Rooftop terrace", alone: "standing", together: "standing side by side", place: "on a rooftop terrace above a city", details: "city skyline, string lights", light: "blue hour light with warm lamps", outfits: ["a black cocktail dress", "an emerald green dress"], photo: "cinematic" },
  fashion: { label: "Fashion photography", alone: "in a poised fashion pose", together: "standing side by side in poised fashion poses", place: "in front of a minimal concrete wall", details: "clean graphic composition", light: "crisp directional light", outfits: ["a white designer dress", "a black designer suit"], photo: "fashion" },
  wedding: { label: "Wedding celebration", alone: "smiling happily", together: "standing side by side, smiling happily", place: "at a festive garden wedding", details: "white flowers, long decorated tables", light: "soft afternoon light", outfits: ["a white wedding dress with fine lace", "a pastel pink bridesmaid dress"], photo: "photorealistic" },
  evening: { label: "Elegant evening", alone: "standing gracefully", together: "standing side by side gracefully", place: "in the lobby of a grand hotel", details: "marble columns, chandeliers", light: "soft cinematic light", outfits: ["a long black evening dress", "a long champagne-colored evening dress"], photo: "luxury" },
  mountain: { label: "Mountain landscape", alone: "standing on a trail", together: "standing side by side on a trail", place: "in front of a mountain landscape", details: "alpine peaks, green meadows, clear air", light: "bright morning light", outfits: ["a red outdoor jacket", "a dark blue outdoor jacket"], photo: "daylight" },
  christmas: { label: "Christmas atmosphere", alone: "smiling warmly", together: "standing side by side, smiling warmly", place: "at a Christmas market", details: "wooden stalls, fir branches, bokeh of fairy lights", light: "warm evening light", outfits: ["a red wool coat", "a cream wool coat"], photo: "photorealistic" },
  paris: { label: "Paris city street", alone: "walking", together: "walking side by side", place: "on a Paris street with Haussmann facades", details: "café terraces, wrought iron balconies", light: "soft daylight", outfits: ["a beige trench coat", "a black coat"], photo: "fashion" },
  italy: { label: "Italian countryside", alone: "standing", together: "standing side by side", place: "in the Tuscan countryside", details: "cypress trees, rolling hills, a stone farmhouse", light: "warm golden hour sunlight", outfits: ["a yellow summer dress", "a white linen dress"], photo: "golden" },
} as const satisfies Record<string, SceneCard>;
export type SceneId = keyof typeof SCENES;
export const SCENE_CARDS: Record<SceneId, SceneCard> = SCENES;

/** Where a LoRA that shows nobody goes. */
export const SLOTS = { clothing: "Clothing", photography: "Photography style", background: "Background", lighting: "Lighting", other: "Additional LoRAs" } as const;
export type Slot = keyof typeof SLOTS;

export type Kind = "women" | "characters" | "clothing" | "hair" | "photography" | "style" | "background" | "lighting" | "effects" | "other";
export const KIND_LABEL: Record<Kind, string> = { women: "Women", characters: "Characters", clothing: "Clothing", hair: "Hairstyles", photography: "Photography", style: "Artistic styles", background: "Backgrounds", lighting: "Lighting", effects: "Special effects", other: "Other LoRAs" };
const NAMES: [Kind, RegExp][] = [
  ["hair", /hair|braid|bangs/i],
  ["clothing", /lingerie|dress|cloth|outfit|(?<![a-z])suit|heels?(?![a-z])|pumps|shoe|wear|uniform/i],
  ["photography", /film|photo|camera|dslr|polaroid|analog/i],
  ["effects", /effect|glow|smoke|spark|detail|slider/i],
  ["lighting", /light(?!n)|offset|shadow/i],
  ["background", /background|landscape|scenery|city|interior/i],
  ["style", /style|retro|neon|anime|manga|paint|art(?![a-z])|illustr|comic|render/i],
];
/** What a LoRA that shows nobody seems to be for, going by its own name. It only decides where it is offered. */
export const kindByName = (name: string): Kind => NAMES.find(([, pattern]) => pattern.test(name))?.[0] ?? "other";
export const slotOf = (kind: Kind): Slot => ({ clothing: "clothing", photography: "photography", style: "photography", background: "background", lighting: "lighting" } as Partial<Record<Kind, Slot>>)[kind] ?? "other";

// ---------- A mix ----------

export interface MixCharacter {
  /** In Women Studio. */
  id: string;
  /** Null means the best version. */
  lora: string | null;
  strength: number | null;
  /** One of OUTFITS, "auto", or the user's own words. The others in the same way. */
  clothing: string;
  hair: string;
  expression: string;
  pose: string;
}
export interface MixExtra {
  sha256: string;
  slot: Slot;
  strength: number | null;
  /** Only for one of the characters. Null is for the whole picture. */
  person: string | null;
}
export type MixMode = "fast" | "high";
export interface MixState {
  /** From left to right. */
  people: MixCharacter[];
  extras: MixExtra[];
  scene: string;
  photo: string;
  background: string;
  lighting: string;
  mode: MixMode;
  improved: boolean;
  prompt: string | null;
  negative: string | null;
  model: string | null;
  ratio: string | null;
  steps: number | null;
  guidance: number | null;
  sampler: string | null;
  seed: number | null;
}
export const EMPTY_MIX: MixState = { people: [], extras: [], scene: "auto", photo: "auto", background: "auto", lighting: "auto", mode: "high", improved: false, prompt: null, negative: null, model: null, ratio: null, steps: null, guidance: null, sampler: null, seed: null };
export const newCharacter = (id: string): MixCharacter => ({ id, lora: null, strength: null, clothing: "auto", hair: "auto", expression: "auto", pose: "auto" });

const SHA256 = /^[0-9a-f]{64}$/;
const PERSON = /^(civitai|training|lora)-[a-z0-9-]{1,80}$/;
/** Whatever was stored or sent, as a mix that can be used. Nobody is in it twice. */
export function readMix(value: unknown): MixState {
  const raw = (typeof value === "object" && value !== null ? value : {}) as Partial<Record<keyof MixState, unknown>>;
  const text = (each: unknown, limit: number) => (typeof each === "string" && each.trim() ? each.slice(0, limit) : null);
  const word = (each: unknown) => text(each, 200) ?? "auto";
  const number = (each: unknown, low: number, high: number, whole = false) => (typeof each === "number" && each >= low && each <= high && (!whole || Number.isInteger(each)) ? each : null);
  const list = (each: unknown) => (Array.isArray(each) ? each.slice(0, 20).filter((one): one is Record<string, unknown> => typeof one === "object" && one !== null) : []);
  const sha = (each: unknown) => (typeof each === "string" && SHA256.test(each) ? each : null);
  const strength = (each: unknown) => number(each, ...LORA_LIMITS.strength);
  const people = list(raw.people).flatMap((each) => (typeof each.id === "string" && PERSON.test(each.id) ? [{ id: each.id, lora: sha(each.lora), strength: strength(each.strength), clothing: word(each.clothing), hair: word(each.hair), expression: word(each.expression), pose: word(each.pose) }] : []));
  const extras = list(raw.extras).flatMap((each) => { const sha256 = sha(each.sha256); return sha256 ? [{ sha256, slot: typeof each.slot === "string" && Object.hasOwn(SLOTS, each.slot) ? (each.slot as Slot) : "other", strength: strength(each.strength), person: typeof each.person === "string" && people.some(({ id }) => id === each.person) ? each.person : null }] : []; });
  return {
    people: people.filter(({ id }, at) => people.findIndex((each) => each.id === id) === at).slice(0, LORA_LIMITS.count),
    extras: extras.filter(({ sha256 }, at) => extras.findIndex((each) => each.sha256 === sha256) === at).slice(0, LORA_LIMITS.count),
    scene: typeof raw.scene === "string" && Object.hasOwn(SCENES, raw.scene) ? raw.scene : "auto",
    photo: typeof raw.photo === "string" && Object.hasOwn(PHOTOS, raw.photo) ? raw.photo : "auto",
    background: word(raw.background),
    lighting: word(raw.lighting),
    mode: raw.mode === "fast" ? "fast" : "high",
    improved: raw.improved === true,
    prompt: text(raw.prompt, MAX_PROMPT_LENGTH),
    negative: typeof raw.negative === "string" ? raw.negative.slice(0, MAX_PROMPT_LENGTH) : null,
    model: text(raw.model, 200),
    ratio: text(raw.ratio, 5),
    steps: number(raw.steps, 1, 60, true),
    guidance: number(raw.guidance, 1, 20),
    sampler: text(raw.sampler, 40),
    seed: number(raw.seed, 0, 4294967295, true),
  };
}

/** What is known about a LoRA that shows nobody. */
export interface ExtraLora {
  sha256: string;
  name: string;
  family: Family;
  words: readonly string[];
  /** Recommended by its page, or null. */
  strength: number | null;
}
export interface MixContext {
  women: readonly Pick<Woman, "id" | "name" | "loras" | "problem">[];
  extras: readonly ExtraLora[];
  models: readonly LocalModel[];
}

export interface BuiltPerson {
  character: MixCharacter;
  name: string;
  lora: WomanLora;
  strength: number;
  /** "on the left", or empty for one alone. */
  place: string;
  clothing: string;
}
export interface Built {
  input: JobInput;
  people: BuiltPerson[];
  model: LocalModel;
  models: LocalModel[];
  size: readonly [number, number];
  ratio: string;
  scene: SceneCard;
  settings: LocalSettings;
  prompt: string;
  /** The text without the user's changes. */
  automatic: string;
  /** What to know before starting. */
  notes: string[];
  /** Graphics memory it needs, in bytes. */
  memory: number;
}
/** Either everything a picture needs, or why it can't be made and what helps. */
export type Mixed = { built: Built; problem: null } | { built: null; problem: string };

const COUNT = ["", "one", "two", "three", "four", "five", "six", "seven", "eight"];
/** Several LoRAs add up in one model, and too much of them breaks the picture. */
const TOGETHER = 1.5;
/** More faces than this are too small for passes of their own. */
export const MOST_PASSES = 4;
const IMPROVED = "subtle catchlights in the eyes, fine natural skin pores, individual strands of hair in focus, balanced exposure, crisp focus on the faces";
const FAMILIES: Family[] = ["sdxl", "sd1"];
const FAMILY_NAME: Record<Family, string> = { sdxl: "SDXL", sd1: "Stable Diffusion 1.5", flux: "FLUX" };

export function placeOf(at: number, count: number): string {
  if (count < 2) return "";
  if (at === 0) return "on the left";
  if (at === count - 1) return "on the right";
  return count === 3 ? "in the middle" : `${["", "second", "third", "fourth", "fifth", "sixth", "seventh"][at]} from the left`;
}
const pick = (all: Record<string, Option>, chosen: string): string | null => (chosen === "auto" ? null : Object.hasOwn(all, chosen) ? all[chosen].text : chosen);
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const both = (names: readonly string[]) => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

export function buildMix(state: MixState, { women, extras, models }: MixContext): Mixed {
  const no = (problem: string): Mixed => ({ built: null, problem });
  if (state.people.length === 0) return no("Select a woman’s photograph first.");
  if (state.people.length + state.extras.length > LORA_LIMITS.count) return no(`Up to ${LORA_LIMITS.count} LoRAs work together. Remove one first.`);
  const found = state.people.map((character) => ({ character, woman: women.find(({ id }) => id === character.id) }));
  const gone = found.find(({ woman }) => !woman || woman.loras.length === 0);
  if (gone) return no(gone.woman ? `${gone.woman.name}: ${gone.woman.problem ?? "her LoRA isn’t on this computer."} Replace her, or put the file back.` : "One of the characters isn’t in Women Studio anymore. Remove or replace her.");
  const styles = state.extras.map((extra) => ({ extra, lora: extras.find(({ sha256 }) => sha256 === extra.sha256) }));
  const lost = styles.find(({ lora }) => !lora);
  if (lost) return no("One of the additional LoRAs isn’t on this computer anymore. Remove it.");

  // One kind of model for everybody.
  const versions = (family: Family) => found.map(({ character, woman }) => woman!.loras.find((lora) => (character.lora ? lora.sha256 === character.lora : true) && lora.family === family));
  const family = FAMILIES.find((each) => versions(each).every(Boolean) && modelsForLora(models, { family: each }).length > 0);
  if (!family) {
    const odd = found.find(({ character, woman }) => character.lora && !woman!.loras.some((lora) => lora.sha256 === character.lora && lora.family === "sdxl"));
    if (odd) return no(`The chosen version of ${odd.woman!.name} is made for another kind of model than the others. Set her version to Automatic.`);
    return no(found.length > 1 ? "These characters’ LoRAs are made for different kinds of models, so they can’t be in one picture. Replace one of them." : "No model here works with her LoRA. Add an SDXL model under Local Models.");
  }
  const misfit = styles.find(({ lora }) => lora!.family !== family);
  if (misfit) return no(`${misfit.lora!.name} is made for ${FAMILY_NAME[misfit.lora!.family]}, but this picture uses ${FAMILY_NAME[family]}. Remove it, or choose a LoRA for ${FAMILY_NAME[family]}.`);

  const usable = modelsForLora(models, { family });
  const model = usable.find(({ id }) => id === state.model) ?? usable[0];
  const several = found.length > 1;
  const separate = state.mode === "high" && found.length <= MOST_PASSES;
  const scene: SceneCard = SCENE_CARDS[state.scene as SceneId] ?? (several ? SCENE_CARDS.friends : SCENE_CARDS.business);
  const photoId = (Object.hasOwn(PHOTOS, state.photo) ? state.photo : scene.photo) as PhotoId;
  const photo = PHOTOGRAPHY[photoId];
  const light = pick(LIGHTING, state.lighting) ?? (state.photo !== "auto" ? photo.light : undefined) ?? scene.light;
  const background = pick(BACKGROUND, state.background) ?? scene.details;
  const loras = versions(family) as WomanLora[];
  const wanted = found.map(({ character }, at) => character.strength ?? loras[at].strength);
  const sum = wanted.reduce((all, each) => all + each, 0);
  const factor = several && !separate ? Math.min(1, TOGETHER / sum) : 1;
  const people: BuiltPerson[] = found.map(({ character, woman }, at) => ({
    character, name: woman!.name, lora: loras[at], place: placeOf(at, found.length),
    // What the user set stays as it is.
    strength: character.strength ?? Math.round(wanted[at] * factor * 20) / 20,
    clothing: pick(OUTFITS, character.clothing) ?? scene.outfits[at % scene.outfits.length],
  }));

  const traits = ({ character, lora }: BuiltPerson) => [...(lora.hair && !character.hair.includes(lora.hair) ? [lora.hair] : []), ...(pick(HAIRSTYLES, character.hair) ? [pick(HAIRSTYLES, character.hair)!] : [])];
  const extraWords = (id: string | null) => styles.filter(({ extra }) => extra.person === id).flatMap(({ lora }) => lora!.words.slice(0, 3));
  // Trigger words only stand where the LoRA works: in each one's own pass, or in the one prompt for all.
  const portrait = (person: BuiltPerson) => {
    const { character, lora, place, clothing } = person;
    const doing = [pick(POSE, character.pose), pick(EXPRESSION, character.expression)].filter(Boolean).join(", ");
    const words = separate && several ? [] : [...triggersOf(lora), ...extraWords(character.id)];
    const about = [...words, ...traits(person)].join(", ");
    return `${person.name}${about ? `, ${about},` : ""} ${several ? `is ${place}` : `is ${scene.alone}`} wearing ${clothing}${doing ? `, ${doing}` : ""}.`;
  };
  const who = several ? `${COUNT[people.length]} distinct adult women ${scene.together}` : "an adult woman";
  const closing = several ? "They have distinct individual appearances, distinct facial features and natural expressions." : "";
  const automatic = [
    ...(extraWords(null).length > 0 ? [`${extraWords(null).join(", ")}.`] : []),
    `${photo.lead} of ${who} ${scene.place}.`,
    ...people.map(portrait),
    closing,
    `${sentence(background)}, ${light}, realistic skin texture, ${photo.text}, authentic body proportions, exceptional detail${state.improved ? `, ${IMPROVED}` : ""}.`,
  ].filter(Boolean).join(" ").slice(0, MAX_PROMPT_LENGTH);
  const prompt = state.prompt?.trim() || automatic;

  const own = (person: BuiltPerson, close: boolean): string => {
    const { character, lora, clothing } = person;
    return [
      triggersOf(lora).join(", "), ...extraWords(character.id), ...extraWords(null),
      `${close ? "close-up portrait photograph" : photo.lead.replace(/^An? /, "").replace(/,$/, "")} of one adult woman`, ...traits(person),
      close ? "" : `(wearing ${clothing.replace(/[()\\:]/g, " ")}:1.3)`, close ? "" : (pick(POSE, character.pose) ?? ""),
      pick(EXPRESSION, character.expression) ?? "natural expression", "looking at the camera",
      close ? "" : scene.place, light, "realistic skin texture, detailed eyes", photoId === "mono" ? "black and white, monochrome" : "natural colors", "sharp focus",
      state.improved ? IMPROVED : "",
    ].filter(Boolean).join(", ").slice(0, MAX_PROMPT_LENGTH);
  };

  const preset = PRESETS[model.variant];
  const standard = model.variant === "standard";
  const sizes = sizesFor(model.family, model.variant);
  const shape = several ? (people.length > 2 ? "16:9" : "3:2") : "2:3";
  const ratio = [state.ratio, shape, "3:2", "1:1"].find((each) => each && each in sizes)!;
  const applied: AppliedLora[] = [
    ...people.map(({ lora, strength }) => ({ sha256: lora.sha256, name: lora.name, strength, modelId: null, versionId: null, versionName: null })),
    ...styles.map(({ extra, lora }) => ({ sha256: lora!.sha256, name: lora!.name, strength: extra.strength ?? lora!.strength ?? DEFAULT_STRENGTH, modelId: null, versionId: null, versionName: null })),
  ];
  const twins = several ? "identical twins, same face, cloned face" : "duplicate person";
  const negative = [DEFAULT_NEGATIVE.replace(/duplicate person/i, twins).slice(0, -1), photo.negative].filter(Boolean).join(", ");
  const passes: MixPerson[] | null = separate ? people.map((person) => ({ lora: person.lora.sha256, name: person.name.slice(0, 60), prompt: own(person, false), face: own(person, true), extras: styles.filter(({ extra }) => extra.person === person.character.id).map(({ lora }) => lora!.sha256) })) : null;
  const settings: LocalSettings = {
    ...settingsFor(model.variant),
    negativePrompt: state.negative ?? `${negative}.`,
    steps: state.steps ?? (standard ? QUALITIES.high.steps : preset.steps),
    guidance: state.guidance ?? (standard ? 6 : preset.guidance),
    ...(state.sampler && preset.samplers.includes(state.sampler) && { sampler: state.sampler }),
    seed: state.seed,
    loras: applied,
    ...(passes && { people: passes }),
    mixer: state,
  };
  const notes = [
    ...(several && !separate && state.mode === "high" ? [`More than ${MOST_PASSES} faces are too small for passes of their own, so this uses Fast Mode.`] : []),
    ...(several && !separate ? ["Fast Mode: all LoRAs work on the whole picture at once, so faces, hair and clothes can mix."] : []),
    ...(separate && !several ? ["High Quality: her face is painted a second time in full detail, so that she looks like herself from a distance too."] : []),
    ...(separate && several ? ["High Quality: each woman is painted in a pass of her own, with only her LoRA. It takes about four times as long as Fast Mode."] : []),
    ...(factor < 1 ? ["Automatic strengths were lowered, so that the LoRAs work together."] : []),
  ];
  return {
    problem: null,
    built: { input: { mode: "local", model: model.id, prompt, aspectRatio: ratio, settings }, people, model, models: usable, size: sizes[ratio], ratio, scene, settings, prompt, automatic, notes, memory: model.size + 1.5e9 },
  };
}

/** The same mix with every automatic choice written down, so that it stays exactly as it is. */
export function freeze(state: MixState, built: Built, seed: number | null = state.seed): MixState {
  const strengths = new Map(built.settings.loras!.map(({ sha256, strength }) => [sha256, strength]));
  return {
    ...state,
    people: built.people.map(({ character, lora, strength }) => ({ ...character, lora: lora.sha256, strength })),
    extras: state.extras.map((extra) => ({ ...extra, strength: strengths.get(extra.sha256) ?? extra.strength })),
    scene: state.scene === "auto" ? (Object.keys(SCENES) as SceneId[]).find((id) => SCENE_CARDS[id] === built.scene)! : state.scene,
    model: built.model.id, ratio: built.ratio, steps: built.settings.steps, guidance: built.settings.guidance, sampler: built.settings.sampler ?? null, negative: built.settings.negativePrompt, seed,
  };
}

/** A mix from LoRAs that were used elsewhere: women get their places, everything else is an addition. */
export function mixFrom(loras: readonly Pick<AppliedLora, "sha256" | "strength">[], women: MixContext["women"], kind: (sha256: string) => Kind): MixState {
  const people: MixCharacter[] = [];
  const extras: MixExtra[] = [];
  for (const { sha256, strength } of loras) {
    const woman = women.find((each) => each.loras.some((lora) => lora.sha256 === sha256));
    if (!woman) extras.push({ sha256, slot: slotOf(kind(sha256)), strength, person: null });
    else if (!people.some(({ id }) => id === woman.id)) people.push({ ...newCharacter(woman.id), lora: sha256, strength });
  }
  return { ...EMPTY_MIX, people, extras };
}

/** A picture that was made before, with its LoRAs and settings. */
export function mixOf(job: Pick<JobView, "settings" | "prompt" | "model" | "aspectRatio">, women: MixContext["women"], kind: (sha256: string) => Kind): MixState | null {
  const { settings } = job;
  if (!settings) return null;
  if (settings.mixer) return { ...readMix(settings.mixer), seed: settings.seed };
  const mix = mixFrom(settings.loras ?? [], women, kind);
  return { ...mix, mode: "fast", prompt: job.prompt, negative: settings.negativePrompt, model: job.model, ratio: job.aspectRatio, steps: settings.steps, guidance: settings.guidance, sampler: settings.sampler ?? null, seed: settings.seed };
}

// ---------- Changing a mix ----------

/** Adds her, or puts her in someone's place. The same woman is never there twice. */
export function withPerson(state: MixState, id: string, at: number = state.people.length): MixState {
  if (state.people.some((each) => each.id === id)) return state;
  if (at >= state.people.length && state.people.length + state.extras.length >= LORA_LIMITS.count) return state;
  const was = state.people[at];
  // The clothes and the pose belong to the place in the picture. Her LoRA and its strength don't.
  const next = was ? { ...was, id, lora: null, strength: null } : newCharacter(id);
  return { ...state, prompt: null, people: was ? state.people.with(at, next) : [...state.people, next], extras: was ? state.extras.map((extra) => (extra.person === was.id ? { ...extra, person: id } : extra)) : state.extras };
}
export const withoutPerson = (state: MixState, id: string): MixState => ({ ...state, prompt: null, people: state.people.filter((each) => each.id !== id), extras: state.extras.filter(({ person }) => person !== id) });
export function movePerson(state: MixState, from: number, to: number): MixState {
  if (!state.people[from] || !state.people[to] || from === to) return state;
  return { ...state, prompt: null, people: state.people.with(from, state.people[to]).with(to, state.people[from]) };
}
/** One LoRA per slot, except for the additional ones. */
export function withExtra(state: MixState, sha256: string, slot: Slot): MixState {
  const rest = state.extras.filter((extra) => extra.sha256 !== sha256 && (slot === "other" || extra.slot !== slot));
  if (state.people.length + rest.length >= LORA_LIMITS.count) return state;
  return { ...state, prompt: null, extras: [...rest, { sha256, slot, strength: null, person: null }] };
}

type Random = () => number;
/** Two different women in a scene, with everything else automatic. */
export function randomMix(women: MixContext["women"], random: Random = Math.random): MixState {
  const all = women.filter(({ problem, loras }) => problem === null && loras.length > 0);
  const first = all[Math.floor(random() * all.length)];
  const rest = all.filter((each) => each !== first);
  const second = rest[Math.floor(random() * rest.length)];
  const scenes = Object.keys(SCENES);
  return { ...EMPTY_MIX, people: [first, second].flatMap((each) => (each ? [newCharacter(each.id)] : [])), scene: scenes[Math.floor(random() * scenes.length)] };
}

/** Women who may be meant by a name. "Hana" can be Hana and Hana 2, and then only the user knows. */
export const named = <W extends { name: string }>(name: string, women: readonly W[]): W[] => women.filter((each) => each.name.toLowerCase().replace(/ \d+$/, "") === name.toLowerCase());

export const EXAMPLES: readonly { names: [string, string]; title: string; scene: SceneId }[] = [
  { names: ["Fiona", "Aaju"], title: "Business", scene: "business" },
  { names: ["Anastasia", "Sofia"], title: "Seville", scene: "plaza" },
  { names: ["Hana", "Valentina"], title: "Summer", scene: "beach" },
  { names: ["Allison", "Amina"], title: "Professional portrait", scene: "office" },
];
export const QUICK: readonly { label: string; people: 1 | 2; show: Kind; scene?: SceneId; open?: "clothing" | "scene" | "photo" }[] = [
  { label: "Two women together", people: 2, show: "women", scene: "friends" },
  { label: "Two women + different outfits", people: 2, show: "women", open: "clothing" },
  { label: "One woman + outfit", people: 1, show: "women", open: "clothing" },
  { label: "Woman + clothing + location", people: 1, show: "women", scene: "plaza", open: "clothing" },
  { label: "Character + artistic style", people: 1, show: "style" },
  { label: "Character + background", people: 1, show: "women", open: "scene" },
  { label: "Character + photography style", people: 1, show: "photography", open: "photo" },
  { label: "Custom combination", people: 2, show: "women" },
];

export const mixName = (built: Built) => `${both(built.people.map(({ name }) => name))} — ${built.scene.label}`;

/** A mix that was saved under a name. */
export interface Combination {
  id: string;
  name: string;
  mix: MixState;
  /** As it was when it was saved. */
  prompt: string;
  negative: string;
  modelName: string;
  people: string[];
  favorite: boolean;
  /** Its photograph, while that is in the history. */
  picture: string | null;
  createdAt: number;
  updatedAt: number;
}
