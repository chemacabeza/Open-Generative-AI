import { AUTO_LOOK, DEFAULT_NEGATIVE, joinParts, NEW_PREFS, ownOf, promptParts, type Look, type Reference, type Scene, type StyleId, type WomanPrefs, nearestRatio, withoutWords } from "./women";

/** The Prompt Gallery: what a photograph shows, as words that make another one like it. Shared by the page and the server. */

// ---------- What the vision model is asked ----------

const TEXTS = ["clothing", "accessories", "hairstyle", "hair_color", "expression", "pose", "location", "background", "lighting", "camera_angle", "style", "colors", "composition", "depth_of_field"] as const;
const SHOTS = ["close-up portrait", "head-and-shoulders portrait", "half-body portrait", "three-quarter portrait", "full-body photograph"] as const;

/** What the gallery can be filtered by. The vision model picks one of each, so nothing has to be guessed from words. */
export const KINDS = {
  style: { label: "Style", all: ["portrait", "beauty", "fashion", "glamour", "boudoir", "lifestyle", "travel", "business", "fitness", "cinematic"] },
  clothing: { label: "Clothing", all: ["dress", "evening dress", "suit", "jeans", "casual", "sportswear", "swimwear", "lingerie", "traditional", "other", "not visible"] },
  place: { label: "Location", all: ["studio", "home", "hotel", "restaurant", "office", "city", "beach", "pool", "nature", "other indoors", "other outdoors", "not visible"] },
  pose: { label: "Pose", all: ["standing", "sitting", "lying", "walking", "kneeling", "leaning", "only the face"] },
  light: { label: "Lighting", all: ["daylight", "golden hour", "sunset", "studio", "cinematic", "night", "indoor lamps"] },
} as const;
export type Kind = keyof typeof KINDS;
export type Kinds = Partial<Record<Kind, string>>;

export type Analysis = Record<(typeof TEXTS)[number], string> & { shot: string; kinds: Kinds };
export const ANALYSIS_LABEL: Record<(typeof TEXTS)[number] | "shot", string> = {
  shot: "Kind of picture", clothing: "Clothing", accessories: "Accessories", hairstyle: "Hairstyle", hair_color: "Hair color", expression: "Expression", pose: "Pose", location: "Location", background: "Background",
  lighting: "Lighting", camera_angle: "Camera angle", style: "Photography style", colors: "Colors", composition: "Composition", depth_of_field: "Depth of field",
};

const choice = (all: readonly string[]) => ({ type: "string", enum: all });
/** Left alone, the model answers "red dress". These lengths make it look closer, and it may still say that something isn't visible. */
const LEAST: Partial<Record<(typeof TEXTS)[number], number>> = { clothing: 28, hairstyle: 18, expression: 18, pose: 30, location: 12, background: 22, lighting: 22, camera_angle: 12, style: 12, colors: 14, composition: 16, depth_of_field: 16 };
/** Only words: with "..." allowed, the model sometimes writes nothing else. */
const wordsOf = (least: number) => ({ type: "string", pattern: `^[a-zA-Z][a-zA-Z0-9 ,'-]{${least - 1},159}$` });
const textOf = (name: (typeof TEXTS)[number]) => (LEAST[name] ? { anyOf: [{ type: "string", enum: ["not visible"] }, wordsOf(LEAST[name])] } : wordsOf(3));
/** Hair and face come first: they are always there. After a first "not visible", the model tends to say it about everything. */
const ORDER = [...new Set([...(["hairstyle", "hair_color", "expression", "pose"] as const), ...TEXTS])];
const FIELDS = { shot: choice(SHOTS), ...Object.fromEntries(ORDER.map((name) => [name, textOf(name)])), ...Object.fromEntries(Object.entries(KINDS).map(([kind, { all }]) => [`${kind}_kind`, choice(all)])) };
export const SCHEMA = { type: "object", properties: FIELDS, required: Object.keys(FIELDS) };

export const QUESTION = `Describe this photograph so precisely that its look can be recreated with another model. The person is an invented adult character.
Answer in English, each text a specific phrase of 4 to 16 words without a full stop: name materials, cut, colors, directions and positions instead of single general words. Describe only what can be seen. Never guess: answer "not visible" for what can't be seen, and "none" for accessories if there are none. Name a city or landmark only if it is unmistakable.
shot: where the picture ends at the bottom. The neck: close-up portrait. The chest: head-and-shoulders portrait. The waist or hips: half-body portrait. The thighs or knees: three-quarter portrait. The feet: full-body photograph.
clothing: every garment with color, material, cut, neckline and what holds it at the shoulders, such as sleeves, wide straps or spaghetti straps. accessories: look closely at both ears, the neck, wrists, fingers and hair, then name the earrings, necklaces, bracelets, rings, glasses, hats and bags that are really there. hairstyle: length, texture, parting and where it falls, without the color. hair_color. expression: eyes, mouth and mood. pose: position of body, head, arms and hands, and where she looks. location: the kind of place, beginning with a word like "in" or "on". background: what is behind her. lighting: source, direction, softness and mood. camera_angle: height and lens impression. style: the kind of photography. colors: palette of the clothes and surroundings, not of skin, eyes or hair. composition: how she is framed. depth_of_field: how sharp the background is.
light_kind: studio only if it was clearly taken in one. place_kind: studio only for a plain backdrop.`;

const NOTHING = /^(?:not (?:clearly )?(?:visible|determinable|applicable|shown)|none(?: visible)?|no (?:visible )?\w+|unknown|unclear|n\/?a)$/i;
/** One phrase of the model's answer, or nothing where it saw nothing. Everyone in this studio is an adult, so no word may suggest otherwise. */
const phrase = (value: unknown) => {
  const text = (typeof value === "string" ? value : "").replace(/[<>{}[\]|\\]/g, " ").replace(/\s+/g, " ").trim().replace(/[.,;:\s]+$/, "").slice(0, 200)
    .replace(/\b(?:young |teenage |teen )?(?:girl|teenager|teen|lady)\b/gi, "woman").replace(/\b(?:young|youthful|teenage|childlike|girlish|schoolgirl)\b ?/gi, "");
  // "facing forward, hands not visible": only the first half says something.
  const said = text.split(/,\s*/).filter((part) => !/\bnot (?:clearly )?visible\b/i.test(part)).join(", ");
  return NOTHING.test(said) ? "" : said;
};

/** The model's answer as this studio keeps it. Null when it isn't one. */
export function readAnalysis(value: unknown): Analysis | null {
  if (typeof value !== "object" || value === null) return null;
  const raw = value as Record<string, unknown>;
  const texts = Object.fromEntries(TEXTS.map((name) => [name, phrase(raw[name])])) as Record<(typeof TEXTS)[number], string>;
  const said = Object.values(texts).filter(Boolean);
  if (said.length < 5) return null;
  // Hair, face, posture and light are in every photograph of a person.
  if ([texts.hairstyle, texts.expression, texts.pose, texts.lighting].filter(Boolean).length < 3) return null;
  // Now and then the model gets stuck, and repeats itself or the question instead of looking at the picture.
  if (new Set(said).size < said.length - 2 || said.some((text) => /\.\.\.|[`?]|full stop|4 to 16|answer in english|specific phrase/i.test(text))) return null;
  const saved = (typeof raw.kinds === "object" && raw.kinds !== null ? raw.kinds : {}) as Record<string, unknown>;
  const kinds = Object.fromEntries((Object.keys(KINDS) as Kind[]).flatMap((kind) => {
    const said = raw[`${kind}_kind`] ?? saved[kind];
    return (KINDS[kind].all as readonly unknown[]).includes(said) ? [[kind, said as string]] : [];
  }));
  // The model likes to call any soft light a studio's. Its own words about the place and the light know better.
  if (kinds.light === "studio" && kinds.place !== "studio") {
    const told = `${texts.lighting} ${texts.background} ${texts.location}`;
    const better = /golden hour|golden sun/i.test(told) ? "golden hour" : /sunset/i.test(told) ? "sunset" : /chandelier|lamp|candle|ambient|\bbar\b/i.test(told) ? "indoor lamps" : /sun|daylight|window|natural light/i.test(told) ? "daylight" : null;
    if (better) kinds.light = better;
    else delete kinds.light;
  }
  return { ...texts, shot: (SHOTS as readonly unknown[]).includes(raw.shot) ? (raw.shot as string) : "portrait", kinds };
}

/** Without the phrases that another part decides: the woman herself, or where the picture ends. */
const without = (text: string, word: RegExp) => text.split(/,\s*|\s+and\s+(?=[^,]*(?:skin|hair)\b)/).filter((part) => part && !word.test(part)).join(", ");
const HAIR_COLOR = /\b(?:(?:light|dark|deep|golden|warm|platinum|strawberry|jet)[ -])?(?:blonde?|brown|brunette|black|red|auburn|ginger|copper|chestnut|gr[ae]y|silver|white|dark|golden)\b(?=[ ,]|$)/gi;
const ending = (text: string, word: RegExp, more: string) => (text && !word.test(text) ? `${text} ${more}` : text);

/**
 * The parts of a prompt that one photograph decides. What wasn't visible is left out, never filled in.
 * The color of hair belongs to the woman and her LoRA, so it isn't among them.
 */
export function sceneOf(seen: Analysis): Scene {
  const where = seen.location.replace(/^in (?=(?:an? |the )?(?:[\w-]+ )*(?:sidewalk|balcony|terrace|rooftop|beach|promenade|boardwalk|bridge|pier)$)/i, "on ");
  const place = where && (/^(?:in|on|at|by|beside|near|under|against|inside|outside|next|along|indoors|outdoors)\b/i.test(where) ? where : `${/\b(?:sidewalk|balcony|terrace|rooftop|beach|promenade|boardwalk|bridge|pier)$/i.test(where) ? "on" : "in"} ${/^(?:an?|the)\b/i.test(where) ? "" : "a "}${where}`).replace(/\ba (?=[aeio])/gi, "an ");
  return {
    subject: `A photorealistic ${seen.shot}${seen.shot === "full-body photograph" ? ", head to toe," : ""} of an adult woman`,
    pose: seen.pose,
    expression: ending(without(seen.expression, /\b(?:blue|green|teal|brown|hazel|gr[ae]y|amber|dark|light)\b.*\beyes\b/i), /expression|smil|gaze|look|laugh|face|eyes|lips/i, "expression"),
    hair: ending(seen.hairstyle.replace(HAIR_COLOR, "").replace(/\s+/g, " ").trim(), /hair|bun|braid|ponytail|updo|bob|curls|waves|strands/i, "hair"),
    clothing: [seen.clothing && (/^(?:wearing|dressed)\b/i.test(seen.clothing) ? seen.clothing : `wearing ${seen.clothing}`), seen.accessories].filter(Boolean).join(", "),
    location: place,
    background: seen.background && !seen.location.toLowerCase().includes(seen.background.toLowerCase()) ? `background of ${seen.background}` : "",
    lighting: ending(seen.lighting, /light|lit|sun|shadow|glow|flash/i, "light"),
    camera: [ending(seen.camera_angle, /angle|lens|level|shot|view|camera/i, "camera angle"), ending(seen.depth_of_field, /depth|focus|blur|bokeh/i, "depth of field")].filter(Boolean).join(", "),
    color: ending(without(seen.colors, /skin|hair|eyes|lips|blonde|brunette/i), /colou?r|palette|tones/i, "color palette"),
    composition: ending(without(seen.composition, /close-?up|shoulder|half|waist|full|three|chest|hips|head|knee/i), /compos|fram|cent(?:er|re)|crop/i, "composition"),
    finish: ending(seen.style, /photo|portrait|editorial/i, "photography"),
  };
}

/** A complete prompt without a trigger word, so that it works for every woman. */
export const promptOf = (scene: Scene) => joinParts(promptParts([], AUTO_LOOK, false, scene));

// ---------- The cards ----------

/** Where the words of a card come from. */
export type Source = "original" | "suggested" | "edited" | "preset" | "made";
export const SOURCE_LABEL: Record<Source, string> = {
  original: "Civitai original",
  suggested: "Suggested from image",
  edited: "Edited by you",
  preset: "Creative preset",
  made: "Prompt of a photograph you made",
};

export interface Settings {
  ratio: string | null;
  steps: number | null;
  guidance: number | null;
  sampler: string | null;
  seed: number | null;
}
export const NO_SETTINGS: Settings = { ratio: null, steps: null, guidance: null, sampler: null, seed: null };

export interface PromptCard {
  /** "photo-123", "template-…", "preset-seville" or "made-…". */
  key: string;
  title: string;
  /** Null for a preset without a picture. */
  picture: string | null;
  width: number;
  height: number;
  /** Whom it shows, if she is in the studio. */
  woman: { id: string; name: string } | null;
  lora: string | null;
  source: Source | null;
  /** Where the words came from before the user changed them. */
  before: Source | null;
  /** Without trigger words. Null while the photograph waits for its analysis. */
  prompt: string | null;
  negative: string | null;
  scene: Scene | null;
  look: Look | null;
  settings: Settings;
  /** Settings exactly as Civitai or the studio's history has them. */
  details: [name: string, value: string][];
  kinds: Kinds;
  analysis: Analysis | null;
  favorite: boolean;
  reference: Reference | null;
  /** Its page on Civitai. */
  page: string | null;
  /** Which model, version and picture it is there. */
  ids: { model: number; version: number | null; image: number | null } | null;
  /** Whose name it carries in the table it came from, for a look. */
  profile: string | null;
  problem: string | null;
  at: number;
}

export interface VisionProgress {
  references: number;
  unique: number;
  originals: number;
  /** Unique photographs with a suggested prompt. */
  done: number;
  remaining: number;
  failed: number;
  /** Pictures on Civitai that aren't on this computer. */
  missing: number;
  state: "running" | "paused" | "waiting" | "finished" | "unavailable";
  /** Why it isn't going on, or what it is doing. */
  message: string | null;
  model: string | null;
  device: "processor" | "graphics card" | null;
  /** Seconds per picture, lately. */
  pace: number | null;
  secondsLeft: number | null;
  cpu: number | null;
  gpu: { busy: number; usedMb: number; totalMb: number } | null;
  /** Free memory of this computer, in GB. */
  memory: number | null;
}

export interface PromptState {
  progress: VisionProgress;
  /** Changes whenever the cards do, so that the page only reads them again when it has to. */
  stamp: string;
  cards?: PromptCard[];
}

// ---------- Professional presets ----------

/** The words are the user's own. The scene names the passages that a choice such as "Change Clothing" replaces. */
interface Preset {
  label: string;
  prompt: string;
  scene: Scene;
  kinds: Kinds;
  /** The drawing that stands in until there is a photograph. */
  drawing: StyleId;
}
const preset = (label: string, drawing: Preset["drawing"], prompt: string, scene: Scene, kinds: Kinds): Preset => ({ label, drawing, prompt, scene: { composition: "", hair: "", ...scene }, kinds });

export const PRO_PRESETS = {
  seville: preset("Seville Golden Hour", "golden-hour",
    "A hyperrealistic editorial photograph of an adult woman walking beside the canal at Plaza de España in Seville, elegant summer dress, natural smile, colorful Andalusian ceramic tiles, golden sunlight, beautiful reflections, 85mm portrait lens, realistic skin texture, cinematic composition and professional photography.",
    { subject: "A hyperrealistic editorial photograph of an adult woman", pose: "walking", location: "beside the canal at Plaza de España in Seville", clothing: "elegant summer dress", expression: "natural smile", lighting: "golden sunlight", camera: "85mm portrait lens" },
    { style: "travel", clothing: "dress", place: "city", pose: "walking", light: "golden hour" }),
  hotel: preset("Luxury Hotel", "luxury",
    "A sophisticated fashion photograph of an adult woman wearing an elegant evening dress inside a luxurious European hotel lobby, marble architecture, warm ambient lighting, polished interiors, natural expression, realistic textures and refined editorial photography.",
    { subject: "A sophisticated fashion photograph of an adult woman", clothing: "wearing an elegant evening dress", location: "inside a luxurious European hotel lobby", lighting: "warm ambient lighting", expression: "natural expression", pose: "", camera: "" },
    { style: "fashion", clothing: "evening dress", place: "hotel", light: "indoor lamps" }),
  beach: preset("Mediterranean Beach", "beach",
    "A professional lifestyle photograph of an adult woman wearing a flowing white summer dress, walking along a Mediterranean beach at sunset, gentle ocean breeze, natural hair movement, warm golden tones, turquoise water and authentic cinematic photography.",
    { subject: "A professional lifestyle photograph of an adult woman", clothing: "wearing a flowing white summer dress", pose: "walking", location: "along a Mediterranean beach", lighting: "at sunset", expression: "", color: "warm golden tones", camera: "" },
    { style: "lifestyle", clothing: "dress", place: "beach", pose: "walking", light: "sunset" }),
  paris: preset("Paris Fashion", "fashion",
    "A high-end fashion portrait of an adult woman standing on a Parisian street, elegant designer-inspired clothing, Autumn atmosphere, classic architecture, soft daylight, natural facial expression, shallow depth of field and professional magazine photography.",
    { subject: "A high-end fashion portrait of an adult woman", pose: "standing", location: "on a Parisian street", clothing: "elegant designer-inspired clothing", lighting: "soft daylight", expression: "natural facial expression", camera: "shallow depth of field" },
    { style: "fashion", clothing: "other", place: "city", pose: "standing", light: "daylight" }),
  business: preset("Business Woman", "business",
    "A photorealistic professional portrait of an adult woman wearing a tailored navy business suit in a modern executive office, confident expression, panoramic city windows, soft natural daylight, sophisticated corporate photography.",
    { subject: "A photorealistic professional portrait of an adult woman", clothing: "wearing a tailored navy business suit", location: "in a modern executive office", expression: "confident expression", lighting: "soft natural daylight", pose: "", camera: "" },
    { style: "business", clothing: "suit", place: "office", light: "daylight" }),
  coffee: preset("Casual Coffee Shop", "casual",
    "A candid lifestyle photograph of an adult woman sitting in a beautiful European coffee shop, casual jeans and a white shirt, holding a coffee cup, natural smile, warm window lighting and authentic everyday photography.",
    { subject: "A candid lifestyle photograph of an adult woman", pose: "sitting", location: "in a beautiful European coffee shop", clothing: "casual jeans and a white shirt", expression: "natural smile", lighting: "warm window lighting", camera: "" },
    { style: "lifestyle", clothing: "jeans", place: "restaurant", pose: "sitting", light: "daylight" }),
  night: preset("Cinematic Night", "cinematic",
    "A cinematic nighttime portrait of an adult woman walking through a modern city, elegant black coat, colorful urban lights, reflections on wet pavement, atmospheric lighting, realistic photography and subtle film grain.",
    { subject: "A cinematic nighttime portrait of an adult woman", pose: "walking", location: "through a modern city", clothing: "elegant black coat", lighting: "atmospheric lighting", expression: "", camera: "" },
    { style: "cinematic", clothing: "other", place: "city", pose: "walking", light: "night" }),
  studio: preset("Professional Studio", "studio",
    "A premium studio portrait of an adult woman, neutral background, softbox lighting, natural skin texture, beautifully detailed eyes, professional makeup, 85mm lens and realistic editorial photography.",
    { subject: "A premium studio portrait of an adult woman", background: "neutral background", location: "", lighting: "softbox lighting", camera: "85mm lens", clothing: "", expression: "", pose: "" },
    { style: "portrait", place: "studio", light: "studio" }),
  sevillesunset: preset("Seville Sunset", "golden-hour",
    "A photorealistic photograph of an adult woman wearing an elegant white summer dress, walking alongside the curved canal at Plaza de España in Seville, colorful ceramic bridges, beautiful Andalusian architecture, golden-hour sunlight, realistic reflections, natural smile, flowing hair, cinematic composition, 85mm portrait photography.",
    { subject: "A photorealistic photograph of an adult woman", clothing: "wearing an elegant white summer dress", pose: "walking", location: "alongside the curved canal at Plaza de España in Seville", background: "colorful ceramic bridges, beautiful Andalusian architecture", lighting: "golden-hour sunlight", expression: "natural smile", hair: "flowing hair", composition: "cinematic composition", camera: "85mm portrait photography" },
    { style: "travel", clothing: "dress", place: "city", pose: "walking", light: "golden hour" }),
  yacht: preset("Luxury Yacht", "beach",
    "A sophisticated lifestyle photograph of an adult woman wearing an elegant linen summer outfit aboard a luxury yacht in the Mediterranean, turquoise water, distant coastline, gentle sea breeze, natural sunlight, realistic skin texture and professional travel photography.",
    { subject: "A sophisticated lifestyle photograph of an adult woman", clothing: "wearing an elegant linen summer outfit", location: "aboard a luxury yacht in the Mediterranean", background: "turquoise water, distant coastline", lighting: "natural sunlight", pose: "", expression: "", camera: "" },
    { style: "lifestyle", clothing: "casual", place: "other outdoors", light: "daylight" }),
  parisevening: preset("Paris Evening", "evening",
    "A fashionable adult woman wearing an elegant red evening dress on a Parisian balcony, illuminated Eiffel Tower in the background, romantic evening atmosphere, warm city lights, natural expression and cinematic portrait photography.",
    { subject: "A fashionable adult woman", clothing: "wearing an elegant red evening dress", location: "on a Parisian balcony", background: "illuminated Eiffel Tower in the background", lighting: "warm city lights", expression: "natural expression", camera: "cinematic portrait photography", pose: "" },
    { style: "fashion", clothing: "evening dress", place: "city", light: "night" }),
  barcelona: preset("Barcelona Rooftop", "cinematic",
    "A stylish adult woman enjoying a rooftop terrace in Barcelona, modern Mediterranean architecture, elegant casual clothing, panoramic city views, soft sunset lighting, natural candid expression and luxury lifestyle photography.",
    { subject: "A stylish adult woman", location: "enjoying a rooftop terrace in Barcelona", clothing: "elegant casual clothing", background: "panoramic city views", lighting: "soft sunset lighting", expression: "natural candid expression", camera: "luxury lifestyle photography", pose: "" },
    { style: "lifestyle", clothing: "casual", place: "city", light: "sunset" }),
  businesswoman: preset("Professional Business Woman", "business",
    "A confident adult businesswoman wearing a tailored navy suit and white blouse, standing inside a modern executive office, panoramic windows, natural daylight, sophisticated corporate portrait, realistic details and professional lighting.",
    { subject: "A confident adult businesswoman", clothing: "wearing a tailored navy suit and white blouse", pose: "standing", location: "inside a modern executive office", background: "panoramic windows", lighting: "natural daylight", camera: "sophisticated corporate portrait", expression: "" },
    { style: "business", clothing: "suit", place: "office", pose: "standing", light: "daylight" }),
  tuscany: preset("Italian Countryside", "natural",
    "An adult woman wearing a floral summer dress in a Tuscan vineyard, rolling hills, traditional Italian countryside, warm afternoon sunlight, natural smile, gentle breeze, soft background blur and editorial travel photography.",
    { subject: "An adult woman", clothing: "wearing a floral summer dress", location: "in a Tuscan vineyard", background: "rolling hills, traditional Italian countryside", lighting: "warm afternoon sunlight", expression: "natural smile", camera: "soft background blur", pose: "" },
    { style: "travel", clothing: "dress", place: "nature", light: "golden hour" }),
  berlin: preset("Berlin Street Photography", "casual",
    "A fashionable adult woman walking through Berlin's historic streets, beige trench coat, dark jeans, autumn leaves, natural urban atmosphere, candid expression, realistic textures and professional 50mm street photography.",
    { subject: "A fashionable adult woman", pose: "walking", location: "through Berlin's historic streets", clothing: "beige trench coat, dark jeans", background: "autumn leaves", lighting: "natural urban atmosphere", expression: "candid expression", camera: "professional 50mm street photography" },
    { style: "lifestyle", clothing: "jeans", place: "city", pose: "walking", light: "daylight" }),
  restaurant: preset("Luxury Restaurant", "luxury",
    "An elegant adult woman seated in a sophisticated restaurant, black evening dress, warm candlelight, beautifully decorated interior, natural expression, subtle makeup, cinematic lighting and high-end editorial photography.",
    { subject: "An elegant adult woman", pose: "seated", location: "in a sophisticated restaurant", clothing: "black evening dress", lighting: "warm candlelight", background: "beautifully decorated interior", expression: "natural expression", camera: "high-end editorial photography" },
    { style: "glamour", clothing: "evening dress", place: "restaurant", pose: "sitting", light: "indoor lamps" }),
  tropical: preset("Tropical Paradise", "beach",
    "An adult woman wearing a flowing Mediterranean-style dress, standing on a tropical beach surrounded by palm trees, white sand, crystal-clear water, natural sunlight, relaxed expression and realistic travel photography.",
    { subject: "An adult woman", clothing: "wearing a flowing Mediterranean-style dress", pose: "standing", location: "on a tropical beach", background: "surrounded by palm trees, white sand, crystal-clear water", lighting: "natural sunlight", expression: "relaxed expression", camera: "realistic travel photography" },
    { style: "travel", clothing: "dress", place: "beach", pose: "standing", light: "daylight" }),
  monochrome: preset("Cinematic Black and White", "black-white",
    "A timeless black-and-white portrait of an adult woman, expressive eyes, dramatic studio lighting, realistic skin texture, elegant clothing, deep shadows, sophisticated composition and professional fine-art photography.",
    { subject: "A timeless black-and-white portrait of an adult woman", expression: "expressive eyes", lighting: "dramatic studio lighting", clothing: "elegant clothing", composition: "sophisticated composition", camera: "professional fine-art photography", color: "", pose: "", location: "", background: "" },
    { style: "cinematic", clothing: "other", place: "studio", light: "studio" }),
  hacienda: preset("Spanish Hacienda", "travel",
    "An adult woman wearing an elegant Andalusian-inspired summer outfit inside a traditional Spanish hacienda, whitewashed walls, orange trees, colorful ceramic tiles, warm sunlight and authentic Mediterranean atmosphere.",
    { subject: "An adult woman", clothing: "wearing an elegant Andalusian-inspired summer outfit", location: "inside a traditional Spanish hacienda", background: "whitewashed walls, orange trees, colorful ceramic tiles", lighting: "warm sunlight", pose: "", expression: "", camera: "" },
    { style: "travel", clothing: "casual", place: "other outdoors", light: "golden hour" }),
  studioportrait: preset("Professional Studio Portrait", "studio",
    "An ultra-realistic studio portrait of an adult woman, natural facial expression, detailed eyes, professional makeup, softbox lighting, neutral background, realistic skin texture, 85mm portrait lens and premium editorial quality.",
    { subject: "An ultra-realistic studio portrait of an adult woman", expression: "natural facial expression", lighting: "softbox lighting", location: "", background: "neutral background", camera: "85mm portrait lens", clothing: "", pose: "" },
    { style: "portrait", place: "studio", light: "studio" }),
} satisfies Record<string, Preset>;
export type PresetId = keyof typeof PRO_PRESETS;

/** For looks that come without a list of their own. */
export const LOOK_NEGATIVE = DEFAULT_NEGATIVE;

// ---------- Using one ----------

const RATIOS = ["1:1", "4:3", "3:4", "3:2", "2:3", "16:9", "9:16"];
// ---------- Looks from a table ----------

/** The collection that the user's table belongs to. */
export const LOOKS = "azulejo-portrait-v1";
export interface LookRow { model: number; profile: string; title: string; ratio: string; prompt: string }

/**
 * Reads a table with a model ID, a profile, a title, a shape and a prompt in each row, separated by "|", tabs or wide spaces.
 * Everything in it is only text. Rows that can't be used are told, never guessed.
 */
export function readLooks(text: string): { rows: LookRow[]; problems: string[] } {
  const [rows, problems, seen]: [LookRow[], string[], Set<number>] = [[], [], new Set()];
  for (const line of text.slice(0, 1_000_000).split(/\r?\n/)) {
    const cells = (line.includes("|") ? line.trim().replace(/^\||\|$/g, "").split("|") : line.trim().split(/\t+|\s{3,}/)).map((cell) => cell.replace(/[\p{Cc}\p{Cf}]/gu, "").trim());
    if (!/^\d+$/.test(cells[0])) continue; // a heading, or text around the table
    const [id, profile, title, ratio, prompt] = cells;
    const model = Number(id);
    const wrong = cells.length !== 5 ? "it doesn’t have five columns" : !Number.isSafeInteger(model) || model < 1 || id.length > 12 ? "its ID isn’t one of Civitai’s" : seen.has(model) ? "its ID is there twice" : !/^\d{1,2}:\d{1,2}$/.test(ratio) ? "its shape isn’t like 4:5" : !profile || !title || !prompt ? "a column is empty" : prompt.length > 1900 || title.length > 120 || profile.length > 80 ? "it is too long" : null;
    if (wrong) problems.push(`${id.slice(0, 12)}: ${wrong}.`);
    else {
      seen.add(model);
      rows.push({ model, profile, title, ratio, prompt });
    }
  }
  return { rows, problems };
}

const GARMENT = "(?:shirt|T-shirt|raincoat|coat|suit|dress|cardigan|windbreaker|jacket|blouse|jumpsuit|sweater|parka|apron|scarf|blazer|smock|skirt|trousers|jeans|headphones)";
/** The clothes in a text like "An adult woman in a cream linen shirt turns …", exactly as they stand there, so that they can be exchanged. */
export const clothingIn = (text: string) => new RegExp(`\\bwoman ((?:in|wearing|with) (?:an? )?(?:[\\w-]+ ){0,6}?${GARMENT}(?: and (?:an? )?(?:[\\w-]+ ){0,4}?${GARMENT})?)\\b`).exec(text)?.[1] ?? "";

/** The usual shape that is closest to a picture. */
export const ratioOf = (width: number, height: number) =>
  width > 0 && height > 0 ? nearestRatio(`${width}:${height}`, RATIOS) : null;

const plain = (text: string) => text.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "");

export interface Filter {
  text: string;
  woman: string;
  /** A Source, "template", "unassigned" for looks whose character isn't here, or "none" for photographs without words. */
  source: string;
  favorites: boolean;
  kinds: Kinds;
}
export const NO_FILTER: Filter = { text: "", woman: "", source: "", favorites: false, kinds: {} };

/** Every word has to be somewhere on the card. */
export function matches(card: PromptCard, filter: Filter): boolean {
  if (filter.favorites && !card.favorite) return false;
  if (filter.woman && card.woman?.id !== filter.woman) return false;
  if (filter.source === "none" ? card.source !== null : filter.source === "unassigned" ? card.profile === null || card.woman !== null : filter.source === "template" ? !card.key.startsWith("template-") : filter.source && card.source !== filter.source && card.before !== filter.source) return false;
  for (const [kind, wanted] of Object.entries(filter.kinds)) if (wanted && card.kinds[kind as Kind] !== wanted) return false;
  const words = plain(filter.text).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const all = plain([card.title, card.woman?.name, card.profile, card.lora, card.prompt, ...Object.values(card.kinds), card.analysis?.hair_color].filter(Boolean).join(" "));
  return words.every((word) => all.includes(word));
}

/** Takes a look over to a woman: all of its settings, with her LoRA, her trigger words and what was set for herself. What was chosen before is replaced. */
export function applyLook({ prompt, negative, scene, look, settings, reference, source }: Pick<PromptCard, "prompt" | "negative" | "scene" | "look" | "settings" | "reference" | "source">, words: readonly string[], own: WomanPrefs = NEW_PREFS): WomanPrefs {
  const hers = ownOf(own);
  const base: WomanPrefs = { ...NEW_PREFS, ...hers, look: look ?? AUTO_LOOK, scene, reference, negative: negative ?? LOOK_NEGATIVE, ratio: settings.ratio, steps: settings.steps ?? hers.steps ?? null, guidance: settings.guidance ?? hers.guidance ?? null, sampler: settings.sampler ?? hers.sampler ?? null, seed: settings.seed };
  // A suggested prompt is exactly what the scene makes, and stays automatic.
  return !prompt || (source === "suggested" && scene) ? base : { ...base, prompt: [...words, withoutWords(prompt, words)].join(", ") };
}
