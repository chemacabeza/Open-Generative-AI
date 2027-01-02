import type { CloudRequest, CloudTool, CloudValues } from "./cloud/tools";
import type { JobInput } from "./jobs";
import { MAX_PROMPT_LENGTH, PRESETS, type LocalModel, type LocalSettings } from "./models";
import { FACE_DETAILS, SKIN_DETAILS } from "./details";
import { whoIs, type Profile } from "./profile";
import { ADULT, AUTO_LOOK, CAMERA, CLOSE, cameraOf, CHOICES, configure, LOCATION, CLOTHING, moodOf, NEW_PREFS, POSE, STYLES, triggersOf, type Extra, type Look, type Scene, type Setup, type Woman } from "./women";
import { characterNegative, faceOf, herWords, skinnedWords, stress } from "./wording";

/** Regenerate Woman: another photograph of the same woman, made from one that is there. Shared by the page and the server. */

/** How a new photograph is made from the one that is there. */
interface Mode {
  label: string;
  about: string;
  /** Begins with the photograph itself, instead of only with her face. */
  begin: boolean;
  /** How far it may move away from it. */
  denoise: number;
  /** What is chosen in this mode, and how the question is put. */
  ask?: { label: string; options: Record<string, { label: string; text: string }>; example: string };
}

/** What can be said about her hair. The color is hers, and goes in front. */
export const HAIRSTYLES: Record<string, { label: string; text: string; traits: Partial<Profile["traits"]>; avoid: string }> = {
  "long-straight": { label: "Long and straight", text: "long straight hair", traits: { length: "long", hairstyle: "straight" }, avoid: "short hair, curly hair, tied hair" },
  "long-wavy": { label: "Long and wavy", text: "long wavy hair", traits: { length: "long", hairstyle: "wavy" }, avoid: "short hair, straight hair, tied hair" },
  curly: { label: "Curly", text: "shoulder-length curly hair", traits: { length: "shoulder", hairstyle: "curly" }, avoid: "straight hair, tied hair" },
  bob: { label: "Bob", text: "short chin-length bob-cut hair", traits: { length: "bob", hairstyle: "straight" }, avoid: "long hair, shoulder-length hair" },
  pixie: { label: "Pixie cut", text: "very short pixie-cut hair", traits: { length: "pixie", hairstyle: "straight" }, avoid: "long hair, shoulder-length hair" },
  ponytail: { label: "Ponytail", text: "hair in a high ponytail", traits: { length: "long", hairstyle: "ponytail" }, avoid: "loose hair, short hair" },
  bun: { label: "Bun", text: "hair in an elegant bun, all hair tied up, bare neck", traits: { length: "long", hairstyle: "bun" }, avoid: "loose hair, long flowing hair, hair over the shoulders, ponytail" },
  braid: { label: "Braid", text: "hair in a side braid over the shoulder", traits: { length: "long", hairstyle: "braid" }, avoid: "loose hair, short hair" },
  bangs: { label: "With bangs", text: "hair with bangs across the forehead", traits: { hairstyle: "bangs" }, avoid: "bare forehead" },
};

export const MODES = {
  improve: { label: "Improve Quality", about: "The same photograph, with finer skin, light and face.", begin: true, denoise: 0.25 },
  portrait: { label: "New Portrait", about: "A new professional portrait of her.", begin: false, denoise: 0.7 },
  "full-body": { label: "Full Body", about: "All of her, from head to toe.", begin: false, denoise: 0.8 },
  pose: { label: "New Pose", about: "Another pose, and still the same woman.", begin: true, denoise: 0.94, ask: { label: "Pose", options: POSE, example: "leaning against a wall with folded arms" } },
  hairstyle: { label: "New Hairstyle", about: "Other hair, and still her face. A lower denoising strength keeps more of her clothes and the place.", begin: true, denoise: 0.93, ask: { label: "Hairstyle", options: HAIRSTYLES, example: "platinum blonde hair in two braids" } },
  outfit: { label: "New Outfit", about: "Other clothes.", begin: true, denoise: 0.93, ask: { label: "Outfit", options: CLOTHING, example: "a green silk blouse and black trousers" } },
  environment: { label: "New Environment", about: "Another place behind her.", begin: true, denoise: 0.92, ask: { label: "Place", options: LOCATION, example: "in a small bookshop in Triana" } },
  custom: { label: "Custom Prompt", about: "Say yourself what changes. A lower denoising strength keeps more of the photograph.", begin: true, denoise: 0.94 },
} as const satisfies Record<string, Mode>;
export type RegenerateMode = keyof typeof MODES;
export const MODE_NAMES = Object.keys(MODES) as RegenerateMode[];
const modeOf = (mode: RegenerateMode): Mode => MODES[mode];

/** Kept with every regenerated photograph. */
export interface Regenerated {
  mode: RegenerateMode;
  /** The same for all variations that were asked for together. */
  batch: string;
  /** A copy of the photograph it was made from. It stays as long as this one. */
  original: string;
  /** Which picture in the history that was, if it is one. */
  job: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export function readRegenerated(value: unknown): Regenerated | null {
  const { mode, batch, original, job } = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  const id = (each: unknown): each is string => typeof each === "string" && UUID.test(each);
  if (typeof mode !== "string" || !Object.hasOwn(MODES, mode) || !id(batch) || !id(original)) return null;
  return { mode: mode as RegenerateMode, batch, original, job: id(job) ? job : null };
}

const SELECTED = "the selected adult woman";
export const POSITIVE = `Professional photorealistic photograph of ${SELECTED}, consistent facial identity, realistic skin texture, natural facial features, anatomically correct proportions, sharp focus, detailed eyes, professional photography, realistic lighting, balanced composition, high-resolution image.`;
export const NEGATIVE = "Different identity, distorted face, asymmetrical eyes, plastic skin, excessive retouching, unrealistic anatomy, duplicated limbs, blurry face, low resolution, artifacts, distorted hands, unnatural proportions.";
export const VARIATIONS = [1, 4, 8] as const;

/** Every choice in the dialog. */
export interface Regeneration {
  mode: RegenerateMode;
  /** One of the mode's options, and the user's own words, which count more. */
  choice: string | null;
  change: string;
  positive: string;
  negative: string;
  /** Null means automatic, as everywhere in Women Studio. */
  model: string | null;
  lora: string | null;
  strength: number | null;
  begin: boolean;
  denoise: number;
  /** Begins with the face in the photograph. */
  face: boolean;
  seed: number | null;
  /** Null follows the photograph. */
  ratio: string | null;
  /** Null leaves it as it is in the photograph, or to the mode. */
  camera: string | null;
  steps: number | null;
  guidance: number | null;
  times: (typeof VARIATIONS)[number];
}

/** The photograph, as far as it is known what it shows. */
export interface Before {
  look: Look;
  scene: Scene | null;
  /** Its shape, such as "832:1216". The nearest one of a model is used. */
  ratio: string | null;
}

const CAMERA_OF: Partial<Record<RegenerateMode, string>> = { portrait: "professional", "full-body": "full-body", pose: "half-body", outfit: "half-body", environment: "half-body" };
/** How far away the camera is, in words that hold against a LoRA that mostly saw portraits. */
const SHOT: Record<string, [text: string, weight: number, seen?: string]> = {
  "full-body": ["full-body photograph from head to toe, wide shot", 1.35, "long legs and shoes on the floor visible"],
  "half-body": ["half-body photograph, head to hips", 1.25, "arms and hands visible"],
};
/** Her face is painted once more by itself. In a picture of more of her, these words would only bring the camera closer. */
const CLOSER = /^(?:detailed eyes|natural facial features|sharp focus|realistic skin texture)$/i;
const PART: Partial<Record<RegenerateMode, "pose" | "clothing" | "location">> = { pose: "pose", outfit: "clothing", environment: "location" };

/** What a mode begins with. Prompts, model, seed and the number of pictures stay when another one is chosen. */
export function startWith(mode: RegenerateMode, before: Before, now?: Regeneration): Regeneration {
  const { begin, denoise, ask } = modeOf(mode);
  const part = PART[mode];
  return {
    positive: POSITIVE, negative: NEGATIVE, model: null, lora: null, strength: null, seed: null, steps: null, guidance: null, times: 1, ...now,
    // Where it is known what she wears, words keep that better than the photograph, which would also keep her pose and the place.
    mode, begin: begin && !(mode === "pose" ? before.scene?.clothing || before.look.clothing !== "auto" : mode === "environment" && before.scene?.clothing), denoise, face: true, change: "",
    choice: ask ? (Object.keys(ask.options).find((key) => !part || key !== before.look[part]) ?? null) : null,
    camera: CAMERA_OF[mode] ?? null,
    ratio: mode === "full-body" ? "9:16" : begin ? null : "2:3",
  };
}

/** What the user's own words are about. The same thing isn't described as it was in the photograph as well, or the photograph wins. */
const TOUCHES: Partial<Record<keyof Scene & keyof Look, RegExp>> = {
  clothing: /\b(?:wear\w*|dress\w*|outfit|clothes|clothing|naked|nude|topless|sweater|pullover|jumper|cardigan|coat|jacket|blazer|suit|shirt|t-shirt|blouse|top|skirt|jeans|trousers|pants|shorts|leggings|hoodie|uniform|gown|kimono|sari|bikini|swimsuit|swimwear|lingerie|costume|armou?r)\b/i,
  location: /\b(?:in|inside|at|on|by|near|under|outside|before|behind|through|along)\s+(?!(?:a|an|the|her|some)?\s*(?:\w+\s+){0,3}(?:dress|sweater|coat|jacket|suit|shirt|blouse|skirt|jeans|gown|hand|hands|hat)\b)/i,
  pose: /\b(?!wearing|smiling|laughing|looking|dressing|morning|evening|lighting|during|clothing|ceiling|building)\w+ing\b|\bpose\b/i,
  expression: /\b(?:smil\w*|laugh\w*|serious|expression|sad|angry|surprised|happy|crying|grin\w*)\b/i,
  lighting: /\b(?:light\w*|sunset|sunrise|night|neon|sunny|candle\w*|golden hour|dark)\b/i,
};

type Person = Pick<Woman, "id" | "loras" | "profile">;

/** What is still missing before it can begin. */
export function missing({ mode, choice, change, positive }: Regeneration): string | null {
  if (!positive.trim()) return "Write a positive prompt first.";
  if (change.trim()) return null;
  if (mode === "custom") return "Say what should change.";
  return modeOf(mode).ask && !choice ? `Choose something, or say it in your own words.` : null;
}

const plain = (text: string) => text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().replace(/[.,\s]+$/, "");
const changeOf = ({ mode, choice, change }: Regeneration) => plain(change) || (choice && modeOf(mode).ask?.options[choice]?.text) || "";
/** The color stays hers, unless the user's own words name one. */
const COLOR = /\b(?:blonde?|brown|brunette|black|red|auburn|ginger|copper|chestnut|gr[ae]y|silver|white|platinum|pink|blue|green|purple)\b/i;
/** Nobody is undressed because nothing was said about clothes. Only the user's own words can ask for that. */
const BARE = /\b(?:nude|nudity|naked|topless|undressed|nipples?|bare (?:breasts?|chest))\b/i;
const DRESSED = "nude, naked, topless, nipples, exposed breasts, see-through clothing";
const uniq = (text: string) => [...new Map(text.split(/,\s*/).map((each) => each.trim().replace(/\.$/, "")).filter(Boolean).map((each) => [each.toLowerCase(), each])).values()].join(", ");
/** As much of a list as the server takes. Whole phrases go, from the end, but never that she is an adult. */
function fitting(list: string): string {
  const [adult, phrases] = [new Set(ADULT.split(", ")), list.split(", ")];
  for (let at = phrases.length - 1; at >= 0 && phrases.join(", ").length >= MAX_PROMPT_LENGTH; at--) if (!adult.has(phrases[at].toLowerCase())) phrases.splice(at, 1);
  return phrases.join(", ");
}
const SKINS = "(?:very |much )?(?:(?:pale|fair|light|medium|olive|tanned|golden|bronzed?|caramel|ebony|brown|dark|deep|black|white|paler|fairer|lighter|darker|sun-kissed)[ -])+";
const IRISES = "(?:(?:pale|light|bright|deep|dark|brown|black|amber|golden|hazel|green|blue|gr[ae]y)[ -])+";
/** "dark-skinned" is said of her, unless somebody or something else follows. */
const HERS = "(?! (?!woman\\b|and\\b|with\\b))";
/** Colors that somebody can ask for in their own words, and what is avoided about them otherwise. "Light on skin" and "a tan coat" aren't colors of her. */
const WISHES = [
  { said: new RegExp(`\\b${IRISES}(?:eyes\\b|eyed\\b${HERS})|\\beyes of ${IRISES.replace("[ -]", "\\b ?")}`, "i"), avoided: /\beyes\b/ },
  { said: new RegExp(`\\b${SKINS}(?:skin\\b|skinned\\b${HERS})|\\b(?:tanned|bronzed)\\b(?! [a-z])|\\b(?:sun|deep|dark|golden)[ -]?tan\\b(?=\\s*(?:$|[.,;!]|and\\b|with\\b|on\\b|from\\b))|\\b(?:a|light) tan\\b(?=\\s*(?:$|[.,;!]|with\\b|from\\b))`, "i"), avoided: /\bskin(?:ned)?\b|\bpale face\b/ },
];

export interface Prepared {
  setup: Setup;
  /** What the model is really asked, with her trigger words and what is known about her. */
  prompt: string;
  settings: LocalSettings;
  /** Whether this model can begin with a photograph, and can paint her face once more. */
  can: { begin: boolean; face: boolean };
  /** False when her face shall look different than in the photograph, such as laughing. Then her LoRA alone paints it. */
  same: boolean;
}

/** Everything about the request except for the pictures. Null when no model fits her. */
export function prepare(woman: Person, wanted: Regeneration, before: Before, models: readonly LocalModel[], extras: readonly Extra[]): Prepared | null {
  const { mode } = wanted;
  const change = changeOf(wanted);
  const own = plain(wanted.change);
  const part = PART[mode];
  const look: Look = { ...before.look, ...(wanted.camera && { camera: wanted.camera }) };
  const scene: Scene = { ...before.scene };
  delete scene.subject;
  if (wanted.camera) delete scene.camera;
  if (part) {
    look[part] = own ? "auto" : (wanted.choice ?? "auto");
    if (own) scene[part] = own;
    else delete scene[part];
    if (part === "location") {
      look.background = "auto";
      for (const each of ["background", "lighting", "pose"] as const) delete scene[each]; // "at a bar, holding a glass" belongs to the old place
    }
  }
  if (mode === "custom") for (const [name, words] of Object.entries(TOUCHES) as [keyof typeof TOUCHES, RegExp][]) if (words.test(own)) {
    look[name] = "auto";
    delete scene[name];
    if (name === "location") {
      look.background = "auto";
      delete scene.background;
    }
  }
  const hair = mode === "hairstyle" ? HAIRSTYLES[own ? "" : (wanted.choice ?? "")] : undefined;
  if (mode === "hairstyle") delete scene.hair;
  const profile = woman.profile && hair ? { ...woman.profile, traits: { ...woman.profile.traits, ...hair.traits } } : woman.profile;
  const setup = configure({ ...woman, profile }, { ...NEW_PREFS, look, scene: Object.keys(scene).length > 0 ? scene : null, model: wanted.model, lora: wanted.lora, strength: wanted.strength, ratio: wanted.ratio ?? before.ratio, steps: wanted.steps, guidance: wanted.guidance, seed: wanted.seed, keep: false }, models, extras);
  if (!setup) return null;
  const { model, lora } = setup;
  const can = { begin: model.family !== "flux", face: model.family === "sdxl" && model.variant === "standard" };
  const begin = wanted.begin && can.begin;
  const strong = (text: string, weight: number) => (model.family === "flux" ? text : stress(text, weight));
  const said = Object.fromEntries(setup.parts);
  const invented = !lora;

  // The color of her hair is hers, and only the style changes.
  const color = invented ? "" : (lora.hair ?? "").replace(/ ?hair$/, "");
  const laughs = mode === "custom" && TOUCHES.expression!.test(own);
  const hairNow = mode === "hairstyle" ? (invented && hair ? said.hair : strong(COLOR.test(change) || !color ? change : /\bhair\b/i.test(change) ? change.replace(/\bhair\b/i, `${color} hair`) : `${color} hair, ${change}`, 1.3)) : mode === "improve" || (invented && begin && wanted.denoise < 0.8) ? "" : invented ? said.hair : (lora.hair ?? "");
  // What isn't known about the photograph isn't said, or it would be changed as well.
  const known = (name: keyof Scene & keyof Look) => !begin || look[name] !== "auto" || name in STYLES[look.style] || Boolean(scene[name]);
  // In a picture that keeps little of the photograph, clothes that aren't mentioned are easily left out.
  const dress = mode !== "improve" && !BARE.test(`${wanted.change} ${wanted.positive} ${scene.clothing ?? ""}`);
  const worn = part !== "clothing" && known("clothing") ? said.clothing : "";
  const parts = {
    // The photograph shows how she looks. Most of her description could only make her different from it, and older.
    who: mode === "improve" ? [] : invented && begin ? [said.eyes] : invented ? ["height", "age", "eyes", ...SKIN_DETAILS, "build", "face", "brows", "lips", ...FACE_DETAILS].map((name) => said[name]) : woman.profile ? ["height", "build", "tint", "eyes"].map((name) => said[name]) : [],
    change: mode === "improve" ? "extremely detailed natural skin with visible pores, refined soft professional lighting, crisp detailed eyes" : mode === "custom" ? strong(change, 1.3) : part ? strong(mode === "pose" && !own && wanted.choice === "sitting" ? "sitting on a chair, her knees and lap visible" : said[part] || change, part === "location" ? 1.25 : 1.35) : "",
    pose: part !== "pose" && known("pose") ? said.pose : "",
    expression: known("expression") ? said.expression : "",
    clothing: worn || (dress && part !== "clothing" && (!begin || wanted.denoise >= 0.8) ? strong("fully clothed", 1.2) : ""),
    place: part !== "location" && known("location") ? said.location : "",
    background: known("background") ? said.background : "",
    lighting: known("lighting") ? said.lighting : "",
    camera: wanted.camera || !begin ? said.camera : "",
  };
  const [shot, weight, seen = ""] = wanted.camera ? (SHOT[wanted.camera] ?? [CAMERA[wanted.camera].shot, 1.1]) : ["", 1];
  const who = whoIs(woman.profile);
  const about = [seen, parts.change, ...(mode === "hairstyle" ? [hairNow, ...parts.who] : [...parts.who, hairNow]), parts.clothing, parts.pose, parts.expression, parts.place, parts.background, parts.lighting, parts.camera].filter(Boolean).join(", ");
  const text = plain(wanted.positive).split(/,\s*/).filter((each) => !seen || !CLOSER.test(each)).join(", ");
  // Her age is in the photograph. With more weight, or once more for the face, it would be painted on top of it.
  // What she always wears, such as glasses, is part of her too. The photograph shows who she is, so where she is from counts for little, and nothing in a picture that keeps only her face. Otherwise her body gets another skin than her face.
  const her = invented && profile ? [herWords(begin ? profile : { ...profile, context: false }, model.family !== "flux", said.tint, [1.4, 0.2]), said.accessories].filter(Boolean).join(", ") : who;
  // "photograph of the selected adult woman" becomes the kind of photograph, of her.
  const place = new RegExp(`(?:\\b(?:photograph|photo|portrait|picture) of )?${SELECTED}`, "i");
  const named = place.test(text) ? text.replace(place, (found) => `${shot ? `${strong(shot, weight)} of ` : found.slice(0, -SELECTED.length)}${her}, ${about}`) : `${[shot && strong(shot, weight), her, about, text].filter(Boolean).join(", ")}`;
  const words = lora ? [...triggersOf(lora), ...setup.extras.flatMap((extra) => extra.words)] : setup.extras.flatMap((extra) => extra.words);
  const prompt = `${[...words, named].join(", ").slice(0, MAX_PROMPT_LENGTH - 1)}.`;

  const every = invented && profile ? characterNegative(profile, { expression: look.expression, close: CLOSE.has(cameraOf(look)), weighted: model.family !== "flux" }) : "";
  // Other eyes or another skin in the user's own words are a wish, and not avoided.
  const wished = mode === "custom" ? WISHES.filter(({ said }) => said.test(own)) : [];
  const fought = new Set(every.split(", ").filter((each) => wished.some(({ avoided }) => avoided.test(each))));
  const allowed = (text: string) => text.split(", ").filter((each) => !fought.has(each)).join(", ");
  const all = allowed(every);
  // What her own colors exclude. With a hairstyle in the user's words, nothing is said against any hair.
  const traits = mode === "hairstyle" && own ? all.split(", ").filter((each) => !/hair|roots|highlights/.test(each)).join(", ") : all;
  const others = begin ? "" : all;
  const avoid = [wanted.negative, mode === "hairstyle" && own ? others.split(", ").filter((each) => !/hair|roots|highlights/.test(each)).join(", ") : others, hair?.avoid ?? "", wanted.camera ? (CAMERA[wanted.camera].negative ?? "") : "", seen ? "close-up, headshot" : "", dress ? DRESSED : "", ADULT];
  const negative = setup.negative ? `${fitting(uniq(avoid.filter(Boolean).join(", ")))}.` : "";
  const settings: LocalSettings = { ...setup.settings, negativePrompt: negative };
  delete settings.face;
  if (can.face) {
    const mine = setup.settings.face;
    // With the face of the photograph, words about wrinkles and the like would only be painted on top of it.
    const face = mine && !wanted.face
      ? { prompt: mode === "hairstyle" && own && said.hair ? mine.prompt.replace(said.hair, () => hairNow) : mine.prompt, negative: mode === "hairstyle" && own ? mine.negative.split(", ").filter((each) => !/hair|roots|highlights/.test(each)).join(", ") : allowed(mine.negative) }
      // Nor is it said where she is from: her face shows that, and a model would paint what it thinks of a country over it.
      : {
        prompt: `${[`${lora ? [...triggersOf(lora), ""].join(", ") : ""}A photorealistic close-up portrait of ${invented && profile ? strong(skinnedWords(profile) || "an adult woman", 1.25) : who}`, invented ? said.tint : "", hairNow || (invented ? said.hair : ""), invented ? said.eyes : "", invented ? said.accessories : "", laughs ? strong(change, 1.2) : moodOf(look, scene), parts.lighting, "realistic skin texture, natural colors, sharp focus on the eyes"].filter(Boolean).join(", ")}.`,
        negative: `${fitting(uniq([wanted.negative, traits, hair?.avoid ?? "", ADULT].filter(Boolean).join(", ")))}.`,
      };
    // Whether a picture still shows her is told by how she looks. A hairstyle of one picture changes nothing about that.
    settings.face = { ...face, who: faceOf(woman.profile), seed: null, keep: false };
  }
  return { setup, prompt, settings, can, same: !(laughs && lora) };
}

/** The pictures as the server prepared them. */
export interface Original {
  original: string;
  /** In the size of the model. */
  picture: string;
  width: number;
  height: number;
  job: string | null;
}

/** The request, with the photograph. */
export function requestOf(woman: Person, wanted: Regeneration, before: Before, { setup, prompt, settings, can, same }: Prepared, { original, picture, job }: Original, batch: string): JobInput {
  const begin = wanted.begin && can.begin;
  return {
    mode: "local", model: setup.model.id, prompt, aspectRatio: setup.ratio,
    settings: { ...settings, ...(begin && { edit: { image: picture, strength: wanted.denoise } }), ...(settings.face && { face: { ...settings.face, ...(wanted.face && same && { from: original }) } }) },
    woman: { id: woman.id, look: lookOf(wanted, before), regenerated: { mode: wanted.mode, batch, original, job } },
  };
}

/** The look that is written down with the new photograph. */
function lookOf({ mode, choice, change, camera }: Regeneration, { look }: Before): Look {
  const part = PART[mode];
  return { ...AUTO_LOOK, ...look, ...(camera && { camera }), ...(part && { [part]: change.trim() || !choice || !(choice in CHOICES[part]) ? "auto" : choice }) };
}

// ---------- MuAPI ----------

const UNFIT = /layer|passthrough|effects|stylist|photo-pack|product|remover|extension|ghibli|color-photo|seedance-2-character|gemini-omni-character/;
const ENHANCER = /upscal|enhancer/;
/** The one place for her photograph. Null when a model needs something else as well. */
export const slotOf = ({ media }: CloudTool) => { const [first, ...rest] = media.filter(({ required }) => required); return first?.type === "image" && rest.length === 0 ? first : null; };
/** Cloud models that can make this from one photograph. */
export const cloudToolsFor = (tools: readonly CloudTool[], mode: RegenerateMode) =>
  tools.filter((tool) => tool.output === "image" && slotOf(tool) && !UNFIT.test(tool.id) && (tool.prompt.shown || (mode === "improve" && ENHANCER.test(tool.id))));

const ASK: Record<RegenerateMode, (change: string) => string> = {
  improve: () => "Improve the quality of this photograph: realistic skin texture, better light, finer facial details. Change nothing else",
  portrait: () => "Make a new professional portrait of the woman in this photograph",
  "full-body": () => "Show the woman in this photograph in full, from head to toe",
  pose: (change) => `Show the woman in this photograph in another pose: ${change}`,
  hairstyle: (change) => `Give the woman in this photograph another hairstyle: ${change}`,
  outfit: (change) => `Dress the woman in this photograph in ${change}`,
  environment: (change) => `Show the woman in this photograph in another place: ${change}`,
  custom: (change) => change,
};
/** These models read sentences. Trigger words and weights would only confuse them. */
export function cloudPrompt(wanted: Regeneration, tool: CloudTool): string {
  if (!tool.prompt.shown) return "";
  const own = tool.fields.some(({ key }) => key === "negative_prompt");
  const camera = wanted.camera && !CAMERA_OF[wanted.mode] ? ` Framing: ${CAMERA[wanted.camera].label.toLowerCase()}.` : "";
  return `${ASK[wanted.mode](changeOf(wanted))}. Keep her face, eye color and identity exactly as they are.${camera} ${plain(wanted.positive).replace(new RegExp(SELECTED, "i"), "the same adult woman")}.${!own && wanted.negative.trim() ? ` Avoid: ${plain(wanted.negative)}.` : ""}`.slice(0, 5000);
}

export function cloudRequestOf(woman: Person, wanted: Regeneration, before: Before, tool: CloudTool, values: CloudValues, { original, job }: Original, batch: string): JobInput {
  const cloud: CloudRequest = { tool: tool.id, values: { ...values, ...(tool.fields.some(({ key }) => key === "negative_prompt") && wanted.negative.trim() && { negative_prompt: wanted.negative.trim() }) }, files: { [slotOf(tool)!.key]: [original] } };
  const ratio = values.aspect_ratio;
  return { mode: "live", model: tool.id, prompt: cloudPrompt(wanted, tool), aspectRatio: typeof ratio === "string" ? ratio : "", cloud, woman: { id: woman.id, look: lookOf(wanted, before), regenerated: { mode: wanted.mode, batch, original, job } } };
}

/** Settings that only this model has, for the form. */
export const hasGuidance = ({ family, variant }: Pick<LocalModel, "family" | "variant">) => PRESETS[variant].negative || (family === "flux" && variant === "flux-dev");
