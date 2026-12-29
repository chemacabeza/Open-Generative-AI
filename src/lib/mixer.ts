import type { JobInput, JobView } from "./jobs";
import { LORA_LIMITS, MAX_PROMPT_LENGTH, PRESETS, settingsFor, sizesFor, type AppliedLora, type Family, type LocalModel, type LocalSettings, type MixPerson } from "./models";
import { clothesOf, DIRECTIONS, FABRICS, COLORS, FOCUS, lensFor, LENSES, lightOf, LIGHTS, LOOKS, MOOD_OUTFITS, NO_TUNING, OLD_LIGHTS, OUTFITS, photoFor, PHOTOGRAPHY, PLACES, tuned, TUNES, type Mood, type Photo, type Place, type Tune, type Tuning } from "./looks";
import { DEFAULT_NEGATIVE, DEFAULT_STRENGTH, EXPRESSION, modelsForLora, POSE, QUALITIES, triggersOf, type Woman, type WomanLora } from "./women";

/** The LoRA Mixer: everything between "these people, this scene" and a complete request for the local engine. Shared by the page and the server. */

interface Option {
  label: string;
  text: string;
}
const options = <K extends string>(all: Record<K, [label: string, text: string]>) =>
  Object.fromEntries((Object.entries(all) as [K, [string, string]][]).map(([key, [label, text]]) => [key, { label, text }])) as Record<K, Option>;

// ---------- What can be chosen ----------

export const HAIRSTYLES = options({
  loose: ["Long and loose", "long loose hair"],
  waves: ["Soft waves", "soft wavy hair"],
  straight: ["Straight", "sleek straight hair"],
  ponytail: ["Ponytail", "hair in a ponytail"],
  bun: ["Bun", "hair in an elegant bun"],
  braid: ["Braid", "braided hair"],
});
export { EXPRESSION as EXPRESSIONS, POSE as POSES };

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
  photo: string;
  /** A landmark or a wide view, which has to stay visible. */
  wide?: true;
}

const GREY = "an elegant light grey business suit", BLACK = "a sophisticated black business suit";
export const SCENES = {
  business: { label: "Professional business portrait", alone: "standing confidently", together: "standing side by side", place: "in a bright modern office lobby", details: "glass walls, clean architecture", light: "soft window light", outfits: [GREY, BLACK, "a navy blue business suit"], photo: "dslr" },
  friends: { label: "Two friends together", alone: "smiling at the camera", together: "standing close together, smiling like good friends", place: "in a lively old town", details: "small cafés, warm facades", light: "natural daylight", outfits: ["a cream knitted sweater and blue jeans", "a dark green blouse and black jeans"], photo: "photorealistic" },
  seville: { label: "Walking through Seville", alone: "walking towards the camera", together: "walking side by side towards the camera", place: "through an old street of Seville, Spain", details: "whitewashed houses, orange trees, iron balconies with flowers", light: "warm Mediterranean sunlight", outfits: ["a light blue summer dress", "a white blouse and beige trousers"], photo: "photorealistic" },
  plaza: { label: "Plaza de España", alone: "standing", together: "standing together", place: "at Plaza de España in Seville", details: "beautiful Andalusian architecture, ceramic tiles, canal reflections", light: "warm golden hour sunlight", outfits: ["an elegant blue dress", "a white summer dress"], photo: "photorealistic", wide: true },
  triana: { label: "Triana at sunset", alone: "leaning on a railing", together: "standing side by side at a railing", place: "by the river in Triana, Seville", details: "the Triana bridge and colorful houses across the Guadalquivir", light: "colorful sunset light", outfits: ["a red summer dress", "a white linen dress"], photo: "golden", wide: true },
  restaurant: { label: "Luxury restaurant", alone: "sitting at a table", together: "sitting side by side at a table", place: "in a luxury restaurant", details: "candles, crystal glasses, elegant interior", light: "warm ambient light", outfits: ["a black evening dress", "a burgundy evening dress"], photo: "luxury" },
  beach: { label: "Beach at sunset", alone: "standing barefoot", together: "standing side by side barefoot", place: "on a wide sandy beach", details: "gentle waves, open sea and horizon", light: "warm sunset light", outfits: ["a white summer dress", "a light blue summer dress"], photo: "golden", wide: true },
  office: { label: "Modern office", alone: "standing at a desk", together: "standing side by side at a desk", place: "in a modern office", details: "large windows, plants, city view", light: "natural daylight", outfits: ["a white blouse and grey trousers", "a dark blue blazer"], photo: "dslr" },
  rooftop: { label: "Rooftop terrace", alone: "standing", together: "standing side by side", place: "on a rooftop terrace above a city", details: "city skyline, string lights", light: "blue hour light with warm lamps", outfits: ["a black cocktail dress", "an emerald green dress"], photo: "cinematic", wide: true },
  fashion: { label: "Fashion photography", alone: "in a poised fashion pose", together: "standing side by side in poised fashion poses", place: "in front of a minimal concrete wall", details: "clean graphic composition", light: "crisp directional light", outfits: ["a white designer dress", "a black designer suit"], photo: "fashion" },
  wedding: { label: "Wedding celebration", alone: "smiling happily", together: "standing side by side, smiling happily", place: "at a festive garden wedding", details: "white flowers, long decorated tables", light: "soft afternoon light", outfits: ["a white wedding dress with fine lace", "a pastel pink bridesmaid dress"], photo: "photorealistic" },
  evening: { label: "Elegant evening", alone: "standing gracefully", together: "standing side by side gracefully", place: "in the lobby of a grand hotel", details: "marble columns, chandeliers", light: "soft cinematic light", outfits: ["a long black evening dress", "a long champagne-colored evening dress"], photo: "luxury" },
  mountain: { label: "Mountain landscape", alone: "standing on a trail", together: "standing side by side on a trail", place: "in front of a mountain landscape", details: "alpine peaks, green meadows, clear air", light: "bright morning light", outfits: ["a red outdoor jacket", "a dark blue outdoor jacket"], photo: "daylight", wide: true },
  christmas: { label: "Christmas atmosphere", alone: "smiling warmly", together: "standing side by side, smiling warmly", place: "at a Christmas market", details: "wooden stalls, fir branches, bokeh of fairy lights", light: "warm evening light", outfits: ["a red wool coat", "a cream wool coat"], photo: "photorealistic" },
  paris: { label: "Paris city street", alone: "walking", together: "walking side by side", place: "on a Paris street with Haussmann facades", details: "café terraces, wrought iron balconies", light: "soft daylight", outfits: ["a beige trench coat", "a black coat"], photo: "fashion" },
  italy: { label: "Italian countryside", alone: "standing", together: "standing side by side", place: "in the Tuscan countryside", details: "cypress trees, rolling hills, a stone farmhouse", light: "warm golden hour sunlight", outfits: ["a yellow summer dress", "a white linen dress"], photo: "golden", wide: true },
} as const satisfies Record<string, SceneCard>;
export type SceneId = keyof typeof SCENES;
export const SCENE_CARDS: Record<SceneId, SceneCard> = SCENES;

/** Where a LoRA that shows nobody goes. */
export const SLOTS = { clothing: "Clothing", photography: "Photography style", background: "Background", lighting: "Lighting", other: "Additional LoRAs" } as const;
export type Slot = keyof typeof SLOTS;

export const KIND_LABEL = {
  women: "Women", characters: "Characters", clothing: "Clothing", hair: "Hairstyles", makeup: "Makeup", accessories: "Accessories", photography: "Photography", poses: "Body poses", expressions: "Facial expressions", style: "Artistic styles",
  background: "Backgrounds", architecture: "Architecture", lighting: "Lighting", details: "Image details", realism: "Realism", effects: "Special effects", other: "Other LoRAs",
} as const;
export type Kind = keyof typeof KIND_LABEL;
const NAMES: [Kind, RegExp][] = [
  ["hair", /hair|braid|bangs/i],
  ["makeup", /make-?up|lipstick|eyeliner|eyeshadow/i],
  ["accessories", /jewel|earring|necklace|glasses|handbag|(?<![a-z])hats?(?![a-z])|accessor/i],
  ["clothing", /lingerie|dress|cloth|outfit|(?<![a-z])suit|heels?(?![a-z])|pumps|shoe|wear|uniform/i],
  ["photography", /film|photo(?!real)|camera|dslr|polaroid|analog/i],
  ["poses", /(?<![a-z])pos(?:e|es|ing)(?![a-z])/i],
  ["expressions", /expression|smile|smiling/i],
  ["realism", /realis|photoreal|skin/i],
  ["details", /detail|sharp|enhance/i],
  ["effects", /effect|glow|smoke|spark|slider/i],
  ["architecture", /architect|building|facade|cathedral/i],
  ["lighting", /light(?!n)|offset|shadow/i],
  ["background", /background|landscape|scenery|city|interior/i],
  ["style", /style|retro|neon|anime|manga|paint|art(?![a-z])|illustr|comic|render/i],
];
/** The kind that belongs to a box, for LoRAs whose box is known. */
export const KIND_OF: Record<Slot, Kind> = { clothing: "clothing", photography: "photography", background: "background", lighting: "lighting", other: "details" };
/** What a LoRA that shows nobody seems to be for, going by its own name, and only then by its trigger words. It decides where it is offered, nothing else. */
export const kindByName = (name: string, words: readonly string[] = []): Kind => [name, words.join(" ")].map((text) => NAMES.find(([, pattern]) => pattern.test(text))?.[0]).find(Boolean) ?? "other";
export const slotOf = (kind: Kind): Slot => ({ clothing: "clothing", photography: "photography", background: "background", lighting: "lighting" } as Partial<Record<Kind, Slot>>)[kind] ?? "other";

// ---------- A mix ----------

export interface MixCharacter {
  /** In Women Studio. */
  id: string;
  /** Null means the best version. */
  lora: string | null;
  strength: number | null;
  /** One of OUTFITS, "auto", or the user's own words. The others in the same way. */
  clothing: string;
  /** Another color or fabric than the outfit's own. */
  color: string | null;
  fabric: string | null;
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
  /** One of LENSES, or "auto". */
  lens: string;
  /** Some of FOCUS. Null leaves it to the studio. */
  focus: string[] | null;
  tuning: Tuning;
  /** One of DIRECTIONS, or "auto". */
  direction: string;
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
export const EMPTY_MIX: MixState = { people: [], extras: [], scene: "auto", photo: "auto", background: "auto", lighting: "auto", lens: "auto", focus: null, tuning: NO_TUNING, direction: "auto", mode: "high", improved: false, prompt: null, negative: null, model: null, ratio: null, steps: null, guidance: null, sampler: null, seed: null };
export const newCharacter = (id: string): MixCharacter => ({ id, lora: null, strength: null, clothing: "auto", color: null, fabric: null, hair: "auto", expression: "auto", pose: "auto" });

const SHA256 = /^[0-9a-f]{64}$/;
const PERSON = /^(civitai|training|lora)-[a-z0-9-]{1,80}$/;
/** Whatever was stored or sent, as a mix that can be used. Nobody is in it twice. */
export function readMix(value: unknown): MixState {
  const raw = (typeof value === "object" && value !== null ? value : {}) as Partial<Record<keyof MixState, unknown>>;
  const text = (each: unknown, limit: number) => (typeof each === "string" && each.trim() ? each.slice(0, limit) : null);
  const word = (each: unknown) => text(each, 200) ?? "auto";
  const one = (each: unknown, all: readonly string[]) => (typeof each === "string" && all.includes(each) ? each : null);
  const number = (each: unknown, low: number, high: number, whole = false) => (typeof each === "number" && each >= low && each <= high && (!whole || Number.isInteger(each)) ? each : null);
  const list = (each: unknown) => (Array.isArray(each) ? each.slice(0, 20).filter((one): one is Record<string, unknown> => typeof one === "object" && one !== null) : []);
  const sha = (each: unknown) => (typeof each === "string" && SHA256.test(each) ? each : null);
  const strength = (each: unknown) => number(each, ...LORA_LIMITS.strength);
  const people = list(raw.people).flatMap((each) => (typeof each.id === "string" && PERSON.test(each.id) ? [{ id: each.id, lora: sha(each.lora), strength: strength(each.strength), clothing: word(each.clothing), color: one(each.color, Object.keys(COLORS)), fabric: one(each.fabric, FABRICS), hair: word(each.hair), expression: word(each.expression), pose: word(each.pose) }] : []));
  const extras = list(raw.extras).flatMap((each) => { const sha256 = sha(each.sha256); return sha256 ? [{ sha256, slot: typeof each.slot === "string" && Object.hasOwn(SLOTS, each.slot) ? (each.slot as Slot) : "other", strength: strength(each.strength), person: typeof each.person === "string" && people.some(({ id }) => id === each.person) ? each.person : null }] : []; });
  return {
    people: people.filter(({ id }, at) => people.findIndex((each) => each.id === id) === at).slice(0, LORA_LIMITS.count),
    extras: extras.filter(({ sha256 }, at) => extras.findIndex((each) => each.sha256 === sha256) === at).slice(0, LORA_LIMITS.count),
    scene: typeof raw.scene === "string" && Object.hasOwn(SCENES, raw.scene) ? raw.scene : "auto",
    photo: word(raw.photo),
    background: word(raw.background),
    lighting: word(raw.lighting),
    lens: one(raw.lens, Object.keys(LENSES)) ?? "auto",
    focus: Array.isArray(raw.focus) ? Object.keys(FOCUS).filter((each) => (raw.focus as unknown[]).includes(each)) : null,
    tuning: Object.fromEntries((Object.keys(TUNES) as Tune[]).map((each) => [each, number((raw.tuning as Partial<Tuning> | null | undefined)?.[each], -2, 2, true) ?? 0])) as Tuning,
    direction: one(raw.direction, Object.keys(DIRECTIONS)) ?? "auto",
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
  /** The text without the user's changes, and what it is made of. */
  automatic: string;
  parts: Parts;
  /** What was chosen, or what the studio chose. */
  photo: Photo;
  lens: string;
  focus: readonly string[];
  light: string;
  /** What to know before starting. */
  notes: string[];
  /** Graphics memory it needs, in bytes. */
  memory: number;
}
/** Pieces of the prompt that belong to one choice each, by their name. A person's have her place in front: "0 clothes". */
export type Parts = Record<string, string>;
/** Either everything a picture needs, or why it can't be made and what helps. */
export type Mixed = { built: Built; problem: null } | { built: null; problem: string };

const COUNT = ["", "one", "two", "three", "four", "five", "six", "seven", "eight"];
/** Several LoRAs add up in one model, and too much of them breaks the picture. */
const TOGETHER = 1.5;
/** More faces than this are too small for passes of their own. */
export const MOST_PASSES = 4;
const IMPROVED = "subtle catchlights in the eyes, fine natural skin pores, individual strands of hair in focus, balanced exposure, crisp focus on the faces";
/** A stranger behind somebody can melt into her hair or her shoulder. */
const BYSTANDERS = "crowd, passers-by, people in the background";
const FAMILIES: Family[] = ["sdxl", "sd1"];
const FAMILY_NAME: Record<Family, string> = { sdxl: "SDXL", sd1: "Stable Diffusion 1.5", flux: "FLUX" };

export function placeOf(at: number, count: number): string {
  if (count < 2) return "";
  if (at === 0) return "on the left";
  if (at === count - 1) return "on the right";
  return count === 3 ? "in the middle" : `${["", "second", "third", "fourth", "fifth", "sixth", "seventh"][at]} from the left`;
}
/** Nothing is said twice. What stands in brackets stays together. */
const once = (all: readonly (string | false | null | undefined)[]): string => {
  const said = new Set<string>();
  return all.flatMap((each) => (!each ? [] : each.includes("(") ? [each] : each.split(/,\s*/))).filter((each) => each && !said.has(each.toLowerCase()) && said.add(each.toLowerCase())).join(", ");
};
/** Where the picture is taken. The user's own words can start with "in" or "at", or simply name the place. */
const whereOf = (words: string) => (/^(at|in|on|by|beside|near|under|inside|outside|along|behind|above|between|through|before|over)\b/i.test(words) ? words : `at ${words}`);

/** The scene: one of the sixteen, or the chosen place with what suits it. */
export function sceneOf(state: Pick<MixState, "scene" | "background" | "people">): { scene: SceneCard; mood: Mood | null; place: Place | null } {
  const several = state.people.length > 1;
  const chosen = Object.hasOwn(SCENES, state.scene) ? SCENE_CARDS[state.scene as SceneId] : null;
  const usual = chosen ?? (several ? SCENE_CARDS.friends : SCENE_CARDS.business);
  if (state.background === "auto") return { scene: usual, mood: null, place: null };
  const place = Object.hasOwn(PLACES, state.background) ? PLACES[state.background] : null;
  if (chosen && !place?.place) return { scene: { ...chosen, details: place?.details ?? state.background }, mood: null, place }; // a scene keeps what they do there
  const mood = place?.mood ?? "everyday";
  return {
    mood, place,
    scene: {
      label: place?.label ?? state.background.slice(0, 40), alone: "standing", together: "standing side by side", place: place ? (place.place ?? "") : whereOf(state.background), details: place?.details ?? "",
      light: place ? LIGHTS[lightOf(place)].text : LIGHTS.daylight.text, outfits: MOOD_OUTFITS[mood].map(({ clothing, color }) => clothesOf(clothing, color)), photo: photoFor(mood), ...(place?.wide && { wide: true as const }),
    },
  };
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
  const { scene } = sceneOf(state);
  const photo: Photo = state.photo === "auto" ? PHOTOGRAPHY[scene.photo] : Object.hasOwn(PHOTOGRAPHY, state.photo) ? PHOTOGRAPHY[state.photo] : { label: state.photo, group: "", lead: "A photograph", text: state.photo, lens: "50", moods: [] };
  const lens = state.lens === "auto" ? lensFor(photo, found.length, scene.wide === true) : state.lens;
  const focus = state.focus ?? (scene.wide || lens === "35" || lens === "24" ? [] : ["blur"]);
  const tune = tuned(state.tuning, state.direction);
  // Deeper shadows and "soft shadows" would contradict each other.
  const calm = (text: string) => (state.tuning.shadows > 0 ? text.split(/,\s*/).filter((each) => !/soft shadows|even light|almost no shadows/.test(each)).join(", ") : text);
  const light = calm((state.lighting === "auto" ? null : (LIGHTS[state.lighting] ?? OLD_LIGHTS[state.lighting])?.text ?? state.lighting) ?? (state.photo !== "auto" ? photo.light : undefined) ?? scene.light);
  const loras = versions(family) as WomanLora[];
  const wanted = found.map(({ character }, at) => character.strength ?? loras[at].strength);
  const sum = wanted.reduce((all, each) => all + each, 0);
  const factor = several && !separate ? Math.min(1, TOGETHER / sum) : 1;
  const people: BuiltPerson[] = found.map(({ character, woman }, at) => ({
    character, name: woman!.name, lora: loras[at], place: placeOf(at, found.length),
    // What the user set stays as it is.
    strength: character.strength ?? Math.round(wanted[at] * factor * 20) / 20,
    clothing: character.clothing === "auto" ? scene.outfits[at % scene.outfits.length] : clothesOf(character.clothing, character.color, character.fabric),
  }));

  const traits = ({ character, lora }: BuiltPerson) => [...(lora.hair && !character.hair.includes(lora.hair) ? [lora.hair] : []), ...(pick(HAIRSTYLES, character.hair) ? [pick(HAIRSTYLES, character.hair)!] : [])];
  const extraWords = (id: string | null) => styles.filter(({ extra }) => extra.person === id).flatMap(({ lora }) => lora!.words.slice(0, 3));
  // Trigger words only stand where the LoRA works: in each one's own pass, or in the one prompt for all.
  const portrait = (person: BuiltPerson) => {
    const { character, lora, place, clothing } = person;
    const doing = [pick(POSE, character.pose), pick(EXPRESSION, character.expression)].filter(Boolean).join(", ");
    const words = separate && several ? [] : [...triggersOf(lora), ...extraWords(character.id)];
    const about = once([...words, ...traits(person)]);
    return `${person.name}${about ? `, ${about},` : ""} ${several ? `is ${place}` : `is ${scene.alone}`} wearing ${clothing}${doing ? `, ${doing}` : ""}.`;
  };
  const who = several ? `${COUNT[people.length]} distinct adult women ${scene.together}` : "an adult woman";
  const closing = several ? "They have distinct individual appearances, distinct facial features and natural expressions." : "";
  const words = once(extraWords(null));
  const parts: Parts = {
    words: words && `${words}.`,
    lead: photo.lead,
    who: `${who}${scene.place && ` ${scene.place}`}.`,
    ...Object.fromEntries(people.flatMap((person, at) => [[`${at} person`, portrait(person)], [`${at} name`, person.name], [`${at} clothes`, `wearing ${person.clothing}`]])),
    closing,
    details: scene.details,
    light,
    tune: once(tune.text),
    style: calm(photo.text),
    lens: LENSES[lens].text,
    focus: once(focus.map((each) => FOCUS[each].text)),
    improved: state.improved ? IMPROVED : "",
  };
  const automatic = [
    parts.words, `${parts.lead} of ${parts.who}`, ...people.map((_, at) => parts[`${at} person`]), closing,
    `${sentence(once([parts.details, light, parts.tune, "realistic skin texture", parts.style, parts.lens, parts.focus, "authentic body proportions", "exceptional detail", parts.improved]))}.`,
  ].filter(Boolean).join(" ").slice(0, MAX_PROMPT_LENGTH);
  const prompt = state.prompt?.trim() || automatic;

  const pass = (person: BuiltPerson, close: boolean): string => {
    const { character, lora, clothing } = person;
    return once([
      triggersOf(lora).join(", "), ...extraWords(character.id), ...extraWords(null),
      `${close ? "close-up portrait photograph" : photo.lead.replace(/^An? /, "").replace(/,$/, "")} of one adult woman`, ...traits(person),
      close ? "" : `(wearing ${clothing.replace(/[()\\:]/g, " ")}:1.3)`, close ? "" : (pick(POSE, character.pose) ?? ""),
      pick(EXPRESSION, character.expression) ?? "natural expression", "looking at the camera",
      close ? "" : scene.place, light, ...tune.text, "realistic skin texture, detailed eyes", photo === PHOTOGRAPHY.mono ? "black and white, monochrome" : "natural colors", "sharp focus",
      state.improved ? IMPROVED : "",
    ]).slice(0, MAX_PROMPT_LENGTH);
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
  const negative = [DEFAULT_NEGATIVE.replace(/duplicate person/i, twins).slice(0, -1), /street|documentary|travel/.test(state.photo) ? null : BYSTANDERS, photo.negative, Object.hasOwn(LIGHTS, state.lighting) && LIGHTS[state.lighting].negative, ...tune.avoid, ...focus.map((each) => FOCUS[each].negative)].filter(Boolean).join(", ");
  const passes: MixPerson[] | null = separate ? people.map((person) => ({ lora: person.lora.sha256, name: person.name.slice(0, 60), prompt: pass(person, false), face: pass(person, true), extras: styles.filter(({ extra }) => extra.person === person.character.id).map(({ lora }) => lora!.sha256) })) : null;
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
    ...(styles.filter(({ extra, lora }) => extra.slot === "photography" || /^(photography|style)$/.test(kindByName(lora!.name, lora!.words))).length > 1 ? ["Two style LoRAs are in this picture. If the result looks wrong, lower the strength of one."] : []),
  ];
  return {
    problem: null,
    built: { input: { mode: "local", model: model.id, prompt, aspectRatio: ratio, settings }, people, model, models: usable, size: sizes[ratio], ratio, scene, settings, prompt, automatic, parts, photo, lens, focus, light, notes, memory: model.size + 1.5e9 },
  };
}

/** The same mix with every automatic choice written down, so that it stays exactly as it is. */
export function freeze(state: MixState, built: Built, seed: number | null = state.seed): MixState {
  const strengths = new Map(built.settings.loras!.map(({ sha256, strength }) => [sha256, strength]));
  return {
    ...state,
    people: built.people.map(({ character, lora, strength }) => ({ ...character, lora: lora.sha256, strength })),
    extras: state.extras.map((extra) => ({ ...extra, strength: strengths.get(extra.sha256) ?? extra.strength })),
    scene: state.scene === "auto" && state.background === "auto" ? (Object.keys(SCENES) as SceneId[]).find((id) => SCENE_CARDS[id] === built.scene)! : state.scene,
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
  const look = lookOf(state), dressed = look === null ? undefined : LOOKS[look].outfits[at];
  // The clothes and the pose belong to the place in the picture. Her LoRA and its strength don't.
  const next = was ? { ...was, id, lora: null, strength: null } : { ...newCharacter(id), ...(dressed && { clothing: dressed.clothing, color: dressed.color ?? null }) };
  return { ...state, people: was ? state.people.with(at, next) : [...state.people, next], extras: was ? state.extras.map((extra) => (extra.person === was.id ? { ...extra, person: id } : extra)) : state.extras };
}
export const withoutPerson = (state: MixState, id: string): MixState => ({ ...state, people: state.people.filter((each) => each.id !== id), extras: state.extras.filter(({ person }) => person !== id) });
export function movePerson(state: MixState, from: number, to: number): MixState {
  if (!state.people[from] || !state.people[to] || from === to) return state;
  return { ...state, people: state.people.with(from, state.people[to]).with(to, state.people[from]) };
}
/** One LoRA per slot and person, except for the additional ones. */
export function withExtra(state: MixState, sha256: string, slot: Slot, person: string | null = null): MixState {
  const rest = state.extras.filter((extra) => extra.sha256 !== sha256 && (slot === "other" || extra.slot !== slot || extra.person !== person));
  if (state.people.length + rest.length >= LORA_LIMITS.count) return state;
  return { ...state, extras: [...rest, { sha256, slot, strength: null, person }] };
}

/** The user's own text after a choice changed. Only the piece that belongs to it is replaced, and only where it still stands as it was written. */
export function carry(text: string, was: Parts, now: Parts): string {
  let next = text;
  const tidy = () => { next = next.replace(/\s+([,.])/g, "$1").replace(/,(?:\s*,)+/g, ",").replace(/,\s*\./g, ".").replace(/\.(?:\s*[,.])+/g, ".").replace(/ {2,}/g, " ").replace(/^[\s,.]+/, "").trimEnd(); };
  const swap = (old: string, by: string, from = 0): boolean => {
    const lower = next.toLowerCase().indexOf(old.toLowerCase(), from);
    if (!old || lower < 0) return false;
    const upper = /^[A-Z]/.test(next.slice(lower)) && (lower === 0 || /[.!?]\s*$/.test(next.slice(0, lower)));
    next = next.slice(0, lower) + (upper ? sentence(by) : by) + next.slice(lower + old.length);
    if (!by) tidy();
    return true;
  };
  const append = (more: string, own: boolean) => { next = own ? `${next.trimEnd()} ${more}`.trim() : `${next.trimEnd().replace(/[.,\s]+$/, "")}, ${more}.`; };
  const seats = [...new Set([...Object.keys(was), ...Object.keys(now)].filter((key) => key.endsWith(" person")).map((key) => Number.parseInt(key)))];
  for (const at of seats) {
    const [old, by] = [was[`${at} person`] ?? "", now[`${at} person`] ?? ""];
    if (old === by || swap(old, by)) continue;
    if (!old) { append(by, true); continue; }
    // She was described in other words. Her clothes can still be found after her name.
    const from = next.indexOf(was[`${at} name`]);
    if (by && from >= 0) {
      swap(was[`${at} clothes`], now[`${at} clothes`], from);
      if (was[`${at} name`] !== now[`${at} name`]) next = next.replaceAll(was[`${at} name`], now[`${at} name`]);
    }
  }
  for (const key of ["words", "lead", "who", "closing", "details", "light", "tune", "style", "lens", "focus", "improved"]) {
    const [old, by] = [was[key] ?? "", now[key] ?? ""];
    if (old === by) continue;
    if (key === "words" && !old) next = `${by} ${next}`;
    else if (!old) append(by, key === "closing");
    else swap(old, by, /^(light|tune|style|lens|focus|improved)$/.test(key) ? Math.max(0, next.toLowerCase().lastIndexOf(old.toLowerCase())) : 0);
  }
  tidy();
  return next.slice(0, MAX_PROMPT_LENGTH);
}
/** A changed mix, in which the user's own prompt follows what was chosen. `before` is used when nobody was selected in between. */
export function followed(was: MixState, next: MixState, context: MixContext, before: Parts | null = null): MixState {
  if (next.prompt === null || next.prompt !== was.prompt) return next;
  const from = buildMix(was, context).built;
  if (from?.automatic === next.prompt) return { ...next, prompt: null }; // nothing in it is the user's own
  const old = from?.parts ?? before, now = buildMix(next, context).built?.parts;
  return old && now ? { ...next, prompt: carry(next.prompt, old, now) } : next;
}
/** A stored mix. If its text would be written differently today, the stored text is kept. */
export function thaw(state: MixState, stored: { prompt: string; negative: string }, context: MixContext): MixState {
  const fresh = { ...state, prompt: null, negative: null };
  const built = buildMix(fresh, context).built;
  if (!built) return state;
  return { ...state, prompt: stored.prompt && stored.prompt !== built.automatic ? stored.prompt : null, negative: stored.negative !== built.settings.negativePrompt ? stored.negative : null };
}

type Random = () => number;
const any = <T>(all: readonly T[], random: Random): T => all[Math.floor(random() * all.length)];
/** Two different women in a scene, with everything else automatic. */
export function randomMix(women: MixContext["women"], random: Random = Math.random): MixState {
  const all = women.filter(({ problem, loras }) => problem === null && loras.length > 0);
  const first = any(all, random);
  const second = any(all.filter((each) => each !== first), random);
  return { ...EMPTY_MIX, people: [first, second].flatMap((each) => (each ? [newCharacter(each.id)] : [])), scene: any(Object.keys(SCENES), random) };
}

// ---------- Complete looks ----------

const PLAIN = { scene: "auto", focus: null, tuning: NO_TUNING, direction: "auto" } as const;
/** One of the complete looks, for whoever is in the mix. LoRAs, faces and settings stay. */
export function withLook(state: MixState, id: string): MixState {
  const { outfits, photo, background, lighting, lens } = LOOKS[id];
  return { ...state, ...PLAIN, photo, background, lighting, lens, people: state.people.map((each, at) => ({ ...each, clothing: outfits[at]?.clothing ?? "auto", color: outfits[at]?.color ?? null, fabric: null })) };
}
/** Which of them this is, or null. */
export const lookOf = (state: MixState): string | null => Object.keys(LOOKS).find((id) => (["photo", "background", "lighting", "lens"] as const).every((key) => LOOKS[id][key] === state[key])) ?? null;

const INDOOR = new Set(["window", "warm-indoor", "candle", "soft-studio"]);
const SUNNY = ["golden-hour", "morning", "daylight", "warm-afternoon", "sunset"];
/** Light that a place can have. */
export const lightsFor = (place: Place): string[] => { const usual = lightOf(place); return INDOOR.has(usual) ? [usual, "cinematic"] : [...new Set([usual, ...SUNNY, ...(place.mood === "evening" ? ["blue-hour"] : [])])]; };
/** A place, with clothes, a style and light that suit it. */
export function surprise(state: MixState, random: Random = Math.random): MixState {
  const id = any(Object.keys(PLACES).filter((each) => PLACES[each].place && each !== state.background), random);
  const place = PLACES[id];
  const suits = (all: Record<string, { moods: readonly Mood[] }>) => Object.keys(all).filter((each) => all[each].moods.includes(place.mood));
  const lighting = any(lightsFor(place), random);
  const photos = suits(PHOTOGRAPHY).filter((each) => !PHOTOGRAPHY[each].light);
  const outfits = suits(OUTFITS);
  return {
    ...state, ...PLAIN, background: id, lighting, photo: photos.length > 0 ? any(photos, random) : photoFor(place.mood), lens: "auto",
    people: state.people.map((each) => { const clothing = any(outfits, random); if (outfits.length > 1) outfits.splice(outfits.indexOf(clothing), 1); return { ...each, clothing, color: null, fabric: null }; }),
  };
}
/** LoRAs that were made for exactly what a preset describes. Together they are a combined preset. */
const PARTNERS: Partial<Record<Slot, Record<string, RegExp>>> = { photography: { vintage: /film photo|analog/i, polaroid: /polaroid|instant film/i }, lighting: { neon: /neon light|city neon/i } };
export const partnerOf = (slot: Slot, id: string, loras: readonly { sha256: string; name: string }[]): string | null => { const pattern = PARTNERS[slot]?.[id]; return (pattern && loras.find(({ name }) => pattern.test(name))?.sha256) ?? null; };
/** What goes well with the other choices, best first. */
export function suggested(state: MixState): Record<"clothing" | "photography" | "background" | "lighting", string[]> {
  const { place, mood, scene } = sceneOf(state);
  const worn = state.people.map(({ clothing }) => (Object.hasOwn(OUTFITS, clothing) ? OUTFITS[clothing].moods[0] : null)).find(Boolean) ?? null;
  const now = mood ?? worn ?? "everyday";
  const suits = (all: Record<string, { moods: readonly Mood[] }>) => Object.keys(all).filter((each) => all[each].moods.includes(now)).sort((a, b) => all[a].moods.indexOf(now) - all[b].moods.indexOf(now));
  return {
    clothing: suits(OUTFITS), photography: [...new Set([mood ? photoFor(mood) : scene.photo, ...suits(PHOTOGRAPHY)])],
    background: Object.keys(PLACES).filter((each) => PLACES[each].place && PLACES[each].mood === (worn ?? now)), lighting: place ? lightsFor(place) : ["daylight", "golden-hour", "window", "cinematic"],
  };
}

/** Women who may be meant by a name. "Hana" can be Hana and Hana 2, and then only the user knows. */
export const named = <W extends { name: string }>(name: string, women: readonly W[]): W[] => women.filter((each) => each.name.toLowerCase().replace(/ \d+$/, "") === name.toLowerCase());

export const EXAMPLES: readonly { names: [string, string]; title: string; scene: SceneId }[] = [
  { names: ["Fiona", "Aaju"], title: "Business", scene: "business" },
  { names: ["Anastasia", "Sofia"], title: "Seville", scene: "plaza" },
  { names: ["Hana", "Valentina"], title: "Summer", scene: "beach" },
  { names: ["Allison", "Amina"], title: "Professional portrait", scene: "office" },
];
export const QUICK: readonly { label: string; people: 1 | 2; show: Kind; scene?: SceneId; open?: Exclude<Slot, "other"> }[] = [
  { label: "Two women together", people: 2, show: "women", scene: "friends" },
  { label: "Two women + different outfits", people: 2, show: "women", open: "clothing" },
  { label: "One woman + outfit", people: 1, show: "women", open: "clothing" },
  { label: "Woman + clothing + location", people: 1, show: "women", scene: "plaza", open: "clothing" },
  { label: "Character + artistic style", people: 1, show: "style" },
  { label: "Character + background", people: 1, show: "women", open: "background" },
  { label: "Character + photography style", people: 1, show: "photography", open: "photography" },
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
