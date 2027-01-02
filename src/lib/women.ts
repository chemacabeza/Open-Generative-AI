import type { JobInput } from "./jobs";
import { MAX_PROMPT_LENGTH, PRESETS, settingsFor, sizesFor, type AppliedLora, type Family, type LocalModel, type LocalSettings } from "./models";
import { BODY_DETAILS, DETAIL_NAMES, FACE_DETAILS, HAIR_DETAILS, SKIN_DETAILS } from "./details";
import { chance, identityOf, profileParts, resolved, whoIs, type Profile } from "./profile";
import { eyesBefore, ownStrengths, skinAgain, skinnedBefore, skinnedWords, skinBefore, whoStrength, whoWords, characterNegative, characterParts, faceOf, faceWords, moodWords } from "./wording";

/** Women Studio: everything between "this woman" and a complete request for the local engine. Shared by the page and the server. */

// ---------- What can be chosen ----------

interface Option {
  label: string;
  /** What it adds to the prompt. */
  text: string;
}
const options = <K extends string>(all: Record<K, [label: string, text: string]>) =>
  Object.fromEntries((Object.entries(all) as [K, [string, string]][]).map(([key, [label, text]]) => [key, { label, text }])) as Record<K, Option>;

export const CLOTHING = options({
  "elegant-dress": ["Elegant dress", "elegant fitted dress"],
  casual: ["Casual clothing", "casual everyday clothing"],
  jeans: ["Jeans and shirt", "blue jeans and a light shirt"],
  suit: ["Business suit", "tailored business suit"],
  "summer-dress": ["Summer dress", "light summer dress"],
  sportswear: ["Sportswear", "modern sportswear"],
  "evening-dress": ["Evening dress", "long evening dress"],
  "white-summer-dress": ["White summer dress", "elegant white summer dress"],
});
export type Clothing = keyof typeof CLOTHING;

export const LOCATION = options({
  seville: ["Seville", "in an old street of Seville, Spain"],
  "plaza-espana": ["Plaza de España", "at the Plaza de España in Seville, with its tiled alcoves and curved arcade"],
  berlin: ["Berlin", "in the streets of Berlin, Germany"],
  madrid: ["Madrid", "on the Gran Vía in Madrid, Spain"],
  paris: ["Paris", "on a Paris boulevard with Haussmann facades"],
  barcelona: ["Barcelona", "in the Gothic Quarter of Barcelona, Spain"],
  beach: ["Beach", "on a sandy beach by the sea"],
  hotel: ["Luxury hotel", "in the lobby of a luxury hotel"],
  apartment: ["Modern apartment", "in a bright modern apartment"],
  restaurant: ["Restaurant", "at a table in a stylish restaurant"],
  pool: ["Swimming pool", "beside a swimming pool"],
  garden: ["Garden", "in a blooming garden"],
  streets: ["City streets", "on a lively city street"],
  studio: ["Photography studio", "in a photography studio with a seamless backdrop"],
});
export type Location = keyof typeof LOCATION;

/** What is seen behind her, apart from the place itself. */
export const BACKGROUND = options({
  blurred: ["Softly blurred", "softly blurred background"],
  plain: ["Plain wall", "plain neutral background"],
  dark: ["Dark", "dark, uncluttered background"],
  "city-lights": ["City lights", "background of blurred city lights"],
  skyline: ["Skyline", "background of a city skyline"],
  architecture: ["Historic architecture", "background of historic architecture"],
  sea: ["Sea", "background of the open sea"],
  greenery: ["Greenery", "background of lush greenery"],
  mountains: ["Mountains", "background of distant mountains"],
});

export const EXPRESSION = options({
  natural: ["Natural", "natural facial expression"],
  "natural-smile": ["Natural smile", "natural smile"],
  smiling: ["Smiling", "warm gentle smile"],
  happy: ["Happy", "happy, laughing expression"],
  confident: ["Confident", "confident expression"],
  serious: ["Serious", "serious, composed expression"],
  relaxed: ["Relaxed", "relaxed expression"],
  "gentle-smile": ["Gentle smile", "subtle gentle smile with closed lips"],
  laughing: ["Laughing", "laughing heartily with an open mouth"],
  sad: ["Sad", "sad melancholic expression, downcast mouth"],
  thoughtful: ["Thoughtful", "thoughtful pensive expression"],
  elegant: ["Elegant", "elegant composed expression with a hint of a smile"],
  shy: ["Shy", "shy bashful smile"],
  surprised: ["Surprised", "surprised expression, raised eyebrows, slightly open mouth"],
  mysterious: ["Mysterious", "mysterious enigmatic expression, intense look"],
  friendly: ["Friendly", "friendly welcoming smile"],
});
/** Where she looks. */
export const GAZE = options({
  camera: ["Into the camera", "looking at the camera"],
  away: ["Past the camera", "looking just past the camera"],
  left: ["To the left", "eyes looking to the left"],
  right: ["To the right", "eyes looking to the right"],
  up: ["Upwards", "eyes looking up"],
  down: ["Downwards", "eyes looking down"],
  distance: ["Into the distance", "gazing into the distance"],
});
export const HEAD = options({
  straight: ["Straight", "head held straight"],
  tilted: ["Tilted", "head slightly tilted"],
  left: ["Turned left", "head turned slightly to the left"],
  right: ["Turned right", "head turned slightly to the right"],
  raised: ["Chin raised", "chin slightly raised"],
  lowered: ["Chin lowered", "chin slightly lowered"],
  shoulder: ["Over her shoulder", "looking back over her shoulder"],
});
export const POSE = options({
  standing: ["Standing", "standing"],
  sitting: ["Sitting", "sitting"],
  walking: ["Walking", "walking towards the camera"],
  "at-camera": ["Looking at camera", "looking at the camera"],
  away: ["Looking away", "looking away from the camera"],
  fashion: ["Fashion pose", "poised fashion pose"],
});
export const LIGHTING = options({
  daylight: ["Natural daylight", "natural daylight"],
  "golden-hour": ["Golden hour", "warm golden hour sunlight"],
  sunset: ["Sunset", "colorful sunset light"],
  cinematic: ["Cinematic lighting", "soft cinematic lighting"],
  studio: ["Studio lighting", "professional studio softbox lighting"],
  night: ["Night photography", "night photography with city lights"],
});
export type Lighting = keyof typeof LIGHTING;

/** From where she is seen. */
export const ANGLE = options({
  "eye-level": ["Eye level", "eye-level camera angle"],
  low: ["From below", "low camera angle, seen slightly from below"],
  high: ["From above", "high camera angle, seen slightly from above"],
  "three-quarter": ["Three-quarter view", "three-quarter view of the face"],
  profile: ["Side profile", "side profile view"],
});

const SHALLOW = "shallow depth of field";
/** A camera choice decides the kind of picture and the lens. */
export const CAMERA: Record<string, Option & { shot: string; negative?: string }> = {
  "close-up": { label: "Close-up", shot: "close-up portrait", text: `professional 85mm close-up photography, ${SHALLOW}` },
  "half-body": { label: "Half body", shot: "half-body portrait", text: `professional 50mm half-body photography, ${SHALLOW}` },
  "full-body": { label: "Full body", shot: "full-body photograph, head to toe,", text: "professional 35mm full-body photography, whole figure in frame", negative: "cropped head, cropped feet" },
  selfie: { label: "Selfie", shot: "selfie", text: "smartphone selfie at arm's length" },
  "full-frame": { label: "Full-frame portrait", shot: "professional full-frame portrait", text: `professional full-frame camera photography, 85mm lens, ${SHALLOW}` },
  professional: { label: "Professional portrait", shot: "professional portrait", text: `professional 85mm portrait photography, ${SHALLOW}` },
};

interface Style {
  label: string;
  /** What it stands for wherever nothing else is chosen. */
  clothing?: Clothing;
  location?: Location;
  lighting?: Lighting;
  camera?: string;
  color?: string;
  finish?: string;
  negative?: string;
  ratio?: string;
  /** Clothes and places it goes with, for the random buttons. Anything, if missing. */
  outfits?: readonly Clothing[];
  places?: readonly Location[];
  lights?: readonly Lighting[];
}

const OUTDOORS: readonly Location[] = ["seville", "plaza-espana", "berlin", "madrid", "paris", "barcelona", "beach", "pool", "garden", "streets"];
const CITIES: readonly Location[] = ["seville", "plaza-espana", "berlin", "madrid", "paris", "barcelona", "streets"];

export const STYLES = {
  auto: { label: "Automatic" },
  hyperrealistic: { label: "Hyperrealistic", color: "true-to-life colors", finish: "hyperrealistic RAW photograph, extremely fine detail, visible skin pores" },
  professional: { label: "Professional portrait", camera: "professional", lighting: "studio", finish: "polished professional headshot, highly detailed editorial photography", outfits: ["suit", "elegant-dress", "jeans"], places: ["studio", "apartment", "hotel"] },
  instagram: { label: "Instagram lifestyle", clothing: "casual", lighting: "daylight", camera: "half-body", color: "bright, fresh colors", finish: "candid lifestyle photograph for social media", ratio: "3:4", outfits: ["casual", "jeans", "summer-dress"], places: [...CITIES, "beach", "restaurant", "apartment", "pool"] },
  fashion: { label: "Fashion photography", clothing: "elegant-dress", camera: "full-body", finish: "high-end fashion magazine editorial", outfits: ["elegant-dress", "evening-dress", "suit", "summer-dress"] },
  evening: { label: "Elegant evening", clothing: "evening-dress", location: "hotel", lighting: "cinematic", finish: "glamorous evening atmosphere, highly detailed editorial photography", outfits: ["evening-dress", "elegant-dress"], places: ["hotel", "restaurant", "paris", "madrid", "streets"], lights: ["cinematic", "night"] },
  casual: { label: "Casual photography", clothing: "casual", lighting: "daylight", camera: "half-body", finish: "relaxed, candid photograph", outfits: ["casual", "jeans", "summer-dress"] },
  business: { label: "Business professional", clothing: "suit", location: "apartment", lighting: "daylight", camera: "half-body", finish: "corporate portrait, highly detailed editorial photography", outfits: ["suit"], places: ["apartment", "hotel", "berlin", "madrid", "streets", "studio"] },
  cinematic: { label: "Cinematic portrait", lighting: "cinematic", color: "cinematic color grading", finish: "film still, dramatic composition, subtle film grain", lights: ["cinematic", "sunset", "night"] },
  luxury: { label: "Luxury lifestyle", clothing: "elegant-dress", location: "hotel", finish: "refined luxury lifestyle editorial", outfits: ["elegant-dress", "evening-dress"], places: ["hotel", "restaurant", "pool", "paris"] },
  beach: { label: "Beach photography", clothing: "summer-dress", location: "beach", lighting: "daylight", camera: "half-body", finish: "sea breeze, bright holiday photograph", outfits: ["summer-dress", "casual"], places: ["beach"] },
  travel: { label: "Travel photography", clothing: "casual", location: "plaza-espana", lighting: "daylight", camera: "half-body", finish: "travel magazine photograph with the landmark in view", outfits: ["casual", "jeans", "summer-dress"], places: ["seville", "plaza-espana", "berlin", "madrid", "paris", "barcelona"] },
  fitness: { label: "Fitness photography", clothing: "sportswear", location: "streets", lighting: "daylight", camera: "half-body", finish: "energetic fitness campaign photograph", outfits: ["sportswear"], places: ["streets", "beach", "garden", "studio"] },
  natural: { label: "Natural beauty", clothing: "casual", location: "garden", lighting: "daylight", camera: "close-up", finish: "minimal makeup, natural beauty photograph", outfits: ["casual", "summer-dress"], places: ["garden", "beach", "apartment"] },
  "black-white": { label: "Black and white", color: "black and white photograph, rich tonal contrast", finish: "timeless monochrome editorial photography", negative: "color, sepia" },
  "full-body": { label: "Full-body portrait", camera: "full-body", finish: "balanced full-length composition, highly detailed editorial photography" },
  studio: { label: "Studio photography", location: "studio", lighting: "studio", camera: "professional", finish: "clean studio photograph, highly detailed", places: ["studio"], lights: ["studio"] },
  "golden-hour": { label: "Golden hour", location: "garden", lighting: "golden-hour", color: "warm natural colors", finish: "glowing backlight, highly detailed editorial photography", places: OUTDOORS, lights: ["golden-hour"] },
} satisfies Record<string, Style>;
export type StyleId = keyof typeof STYLES;
const styleOf = (id: StyleId): Style => STYLES[id];

/** What fits where, so that a random choice makes sense. */
const FITS: Record<Location, { outfits: readonly Clothing[]; lights: readonly Lighting[] }> = (() => {
  const day = ["daylight", "golden-hour", "sunset"] as const;
  const city = { outfits: ["elegant-dress", "casual", "jeans", "suit", "summer-dress"], lights: [...day, "night"] } as const;
  return {
    seville: city, "plaza-espana": city, berlin: city, madrid: city, paris: { ...city, outfits: [...city.outfits, "evening-dress"] }, barcelona: city,
    streets: { ...city, outfits: [...city.outfits, "sportswear", "evening-dress"] },
    beach: { outfits: ["summer-dress", "casual", "sportswear"], lights: day },
    pool: { outfits: ["summer-dress", "casual", "elegant-dress"], lights: day },
    garden: { outfits: ["summer-dress", "casual", "jeans", "elegant-dress", "sportswear"], lights: day },
    hotel: { outfits: ["elegant-dress", "evening-dress", "suit"], lights: ["cinematic", "night"] },
    restaurant: { outfits: ["elegant-dress", "evening-dress", "suit", "casual"], lights: ["cinematic", "daylight"] },
    apartment: { outfits: ["casual", "jeans", "suit", "elegant-dress"], lights: ["daylight", "cinematic"] },
    studio: { outfits: ["elegant-dress", "evening-dress", "suit", "casual", "jeans", "sportswear", "summer-dress"], lights: ["studio", "cinematic"] },
  };
})();

/** The choices about a picture. "auto" leaves one to the style, or to the studio. */
export interface Look {
  style: StyleId;
  clothing: string;
  location: string;
  background: string;
  expression: string;
  pose: string;
  gaze: string;
  head: string;
  camera: string;
  angle: string;
  lighting: string;
}
export const AUTO_LOOK: Look = { style: "auto", clothing: "auto", location: "auto", background: "auto", expression: "auto", gaze: "auto", head: "auto", pose: "auto", camera: "auto", angle: "auto", lighting: "auto" };
export const CHOICES = { clothing: CLOTHING, location: LOCATION, background: BACKGROUND, expression: EXPRESSION, gaze: GAZE, head: HEAD, pose: POSE, camera: CAMERA, angle: ANGLE, lighting: LIGHTING } as const satisfies Record<string, Record<string, Option>>;
export type Choice = keyof typeof CHOICES;
export const CHOICE_LABEL: Record<Choice, string> = { clothing: "Clothing", location: "Location", background: "Background", expression: "Expression", gaze: "Gaze direction", head: "Head position", pose: "Pose", camera: "Camera", angle: "Camera angle", lighting: "Lighting" };
/** The usual size that is closest to a shape such as "4:5". */
export function nearestRatio(ratio: string, all: readonly string[]): string | null {
  const shape = (each: string) => { const [width, height] = each.split(":").map(Number); return Math.log(width / height); };
  return Number.isFinite(shape(ratio)) ? (all.toSorted((a, b) => Math.abs(shape(a) - shape(ratio)) - Math.abs(shape(b) - shape(ratio)))[0] ?? null) : null;
}

const known = (choice: Choice, key: string): Option | undefined => (Object.hasOwn(CHOICES[choice], key) ? (CHOICES[choice] as Record<string, Option>)[key] : undefined);

export function readLook(value: unknown): Look {
  const raw = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  const look = { ...AUTO_LOOK };
  if (typeof raw.style === "string" && Object.hasOwn(STYLES, raw.style)) look.style = raw.style as StyleId;
  for (const choice of Object.keys(CHOICES) as Choice[]) {
    const key = raw[choice];
    if (typeof key === "string" && known(choice, key)) look[choice] = key;
  }
  return look;
}

/** "Elegant evening, Evening dress, Paris", or "Automatic". */
export const describeLook = (look: Look) =>
  [...(look.style === "auto" ? [] : [STYLES[look.style].label]), ...(Object.keys(CHOICES) as Choice[]).flatMap((choice) => known(choice, look[choice])?.label ?? [])].join(", ") || "Automatic";

// ---------- The prompt ----------

export const DEFAULT_NEGATIVE = "Blurry, low resolution, distorted anatomy, malformed hands, extra fingers, duplicate person, distorted facial features, plastic skin, unnatural proportions, watermark, text, oversaturated colors, unrealistic shadows, poor composition.";
const IMPROVEMENTS = "subtle catchlights in the eyes, fine natural skin pores, individual strands of hair in focus, balanced exposure, crisp focus on the face";

/** Poses that only say where she looks. */
const LOOKING = new Set(["at-camera", "away"]);

/** The parts of a prompt under fixed names, so that one choice can be exchanged in a text that was edited by hand. */
type Parts = [name: string, text: string][];

/** What a photograph or a preset decides about a prompt, by part. An empty text leaves that part out. Every choice of the user counts more. */
const SCENE = ["subject", "pose", "expression", "hair", "clothing", "location", "background", "lighting", "camera", "color", "composition", "finish"] as const;
export type Scene = Partial<Record<(typeof SCENE)[number], string>>;
export function readScene(value: unknown): Scene | null {
  if (typeof value !== "object" || value === null) return null;
  const raw = value as Record<string, unknown>;
  const scene = Object.fromEntries(SCENE.flatMap((part) => (typeof raw[part] === "string" ? [[part, (raw[part] as string).slice(0, 500)]] : [])));
  return Object.keys(scene).length > 0 ? scene : null;
}

export function promptParts(words: readonly string[], look: Look, improved: boolean, scene: Scene | null = null, profile: Profile | null = null, extra: readonly string[] = []): Parts {
  const style = styleOf(look.style);
  const pick = (choice: "clothing" | "location" | "lighting") => (known(choice, look[choice]) ?? known(choice, style[choice] ?? ""))?.text ?? scene?.[choice];
  const wanted = CAMERA[look.camera] ?? CAMERA[style.camera ?? ""];
  const camera = wanted ?? CAMERA.professional;
  const own = profileParts(profile);
  const subject = wanted ? undefined : scene?.subject;
  const seen = look.style === "auto" ? scene : null; // another style brings its own colors and finish
  return [
    ["words", words.join(", ")],
    ["subject", subject ?? `A photorealistic ${camera.shot} of ${whoIs(profile)}`],
    ["who", subject && profile ? whoIs(profile) : ""],
    ["height", own.height],
    ["build", own.body],
    ["tint", own.skin],
    ["eyes", own.eyes],
    ["face", own.face],
    ["brows", own.brows],
    ["lips", own.lips],
    // Where she looks is said once: a gaze of its own counts more than the pose.
    ["pose", (known("gaze", look.gaze) && LOOKING.has(look.pose) ? "" : known("pose", look.pose)?.text) ?? scene?.pose ?? ""],
    ["expression", known("expression", look.expression)?.text ?? scene?.expression ?? EXPRESSION.natural.text],
    ["gaze", known("gaze", look.gaze)?.text ?? ""],
    ["head", known("head", look.head)?.text ?? ""],
    ["hair", own.hair || (scene?.hair ?? "")],
    ...DETAIL_NAMES.map((each): Parts[number] => [each, own[each]]),
    ["makeup", own.makeup],
    ["skin", "realistic skin texture, beautifully detailed eyes"],
    ["clothing", pick("clothing") ?? "elegant casual clothing"],
    ["accessories", own.accessories && `wearing ${own.accessories}`],
    ["manner", own.manner],
    ["work", own.work],
    ["body", "natural proportions"],
    ["location", pick("location") ?? ""],
    // Another place has another background.
    ["background", known("background", look.background)?.text ?? ((known("location", look.location) ?? known("location", style.location ?? "")) ? "" : scene?.background) ?? ""],
    ["lighting", pick("lighting") ?? LIGHTING.cinematic.text],
    ["camera", (wanted ? undefined : scene?.camera) ?? camera.text],
    ["angle", known("angle", look.angle)?.text ?? ""],
    ["shadows", "realistic shadows"],
    ["color", style.color ?? (seen?.color || "natural colors")],
    ["composition", scene?.composition ?? ""],
    ["finish", style.finish ?? (seen?.finish ? `${seen.finish}, highly detailed` : null) ?? "sophisticated composition, highly detailed editorial photography"],
    ["improved", improved ? IMPROVEMENTS : ""],
    ["extra", extra.join(", ")],
  ];
}

/** Pictures in which a face fills so much that nothing below her shoulders shows. */
export const CLOSE = new Set(["close-up", "selfie"]);
/** Pictures in which her face is small. Words about its details would only bring the camera closer. */
const FAR = new Set(["half-body", "full-body"]);
export const cameraOf = (look: Look) => (look.camera in CAMERA ? look.camera : (styleOf(look.style).camera ?? "professional"));
export const moodOf = (look: Look, scene: Scene | null) => known("expression", look.expression)?.text ?? scene?.expression ?? EXPRESSION.natural.text;

/**
 * The same for an invented character. Nothing but words shows a model how she looks, so what decides that comes first, with weights on what was chosen.
 * What contradicts something else, says nothing or says it twice is left out. The names of the parts are the same, so a text of the user's own can still be changed by choice.
 */
export function inventedParts(look: Look, improved: boolean, scene: Scene | null, profile: Profile, extra: readonly string[], weighted: boolean): Parts {
  const all = Object.fromEntries(promptParts([], look, improved, scene, profile, extra));
  const camera = cameraOf(look);
  const far = FAR.has(camera);
  const own = characterParts(profile, { expression: look.expression, close: CLOSE.has(camera), weighted });
  const who = whoIs(profile);
  // "Portrait" alone brings the camera to her face, whatever comes before it. Arms and hands keep it away.
  const [her, origin] = whoWords(profile, weighted);
  const strong = (text: string) => text.replace(who, () => her).replace("half-body portrait of", "half-body photograph, head to hips, of").replace("full-body photograph, head to toe, of", (shot) => (weighted ? "(full-body photograph, head to toe, wide shot:1.4) of" : shot));
  // All of her only fits if nothing else asks for her face: no weight on her eyes, no headshot, and something to stand on.
  const whole = camera === "full-body";
  const stressed = (text: string) => (weighted ? `(${text}:1.2)` : text);
  const stands = far && !/\b(?:sit|walk|stand|lean|lying|run|danc|fashion pose)/i.test(all.pose) ? "standing with relaxed arms, hands visible" : "";
  const parts: Record<string, string> = {
    ...all, subject: strong(all.subject), her: origin && strong(all.who), who: origin || strong(all.who), expression: moodWords(all.expression, look.expression, weighted), height: own.height, build: own.body, tint: own.skin, eyes: own.eyes, hair: own.hair, makeup: own.makeup, manner: own.manner,
    age: far ? "" : own.age, face: far ? "" : own.face, brows: far ? "" : own.brows, lips: far ? "" : own.lips,
    ...(far && Object.fromEntries([...FACE_DETAILS, ...SKIN_DETAILS].map((each) => [each, ""]))),
    pose: [stands, all.pose || (all.gaze ? "" : "looking at the camera")].filter(Boolean).join(", "),
    clothing: all.clothing && !/^(?:wearing|in|with) /.test(all.clothing) ? `wearing ${all.clothing}` : all.clothing,
    accessories: own.accessories && `with ${own.accessories}`,
    skin: "realistic skin texture", body: "", shadows: "", again: skinAgain(profile, weighted, CLOSE.has(camera)),
    ...(whole && { eyes: own.eyes.replace(/^\((.*):[\d.]+\)$/, "$1"), feet: stressed("legs, feet and shoes on the floor visible"), room: "space above her head and below her shoes", finish: all.finish.replace("professional headshot", "professional photograph") }),
  };
  const order = far
    ? ["subject", "her", "tint", "who", "height", "build", ...BODY_DETAILS, "clothing", ...(whole ? ["feet", "room", "composition"] : []), "pose", "expression", "gaze", "head", "hair", ...HAIR_DETAILS, "eyes", "accessories", "location", "background", "lighting"]
    : ["subject", "her", "tint", "who", "height", "hair", "eyes", "age", ...HAIR_DETAILS, ...SKIN_DETAILS, "build", "face", "brows", "lips", ...FACE_DETAILS, "expression", "gaze", "head", "pose", ...BODY_DETAILS, "makeup", "clothing", "accessories", "location", "background", "lighting"];
  const said = new Set<string>();
  const once = (text: string) => text.split(", ").filter((each) => !said.has(each.toLowerCase()) && said.add(each.toLowerCase())).join(", ");
  return ["words", ...order, ...["age", "face", "brows", "lips", ...FACE_DETAILS, ...SKIN_DETAILS, "makeup", "camera", "angle", "skin", "color", "feet", "room", "composition", "finish", "manner", "work", "improved", "extra", "body", "shadows", "again"].filter((name) => !order.includes(name))].map((name) => [name, once(parts[name] ?? "")]);
}

export const joinParts = (parts: Parts) => `${parts.flatMap(([, text]) => text || []).join(", ")}.`;

/** Parts that are short, or the user's own. They only count where they stand between commas, never inside something else. */
const APART = new Set<string>([...DETAIL_NAMES, "gaze", "head", "extra"]);
/** Where a part stands in a text: between commas if it does, otherwise as whole words. -1 where it isn't. */
function placeOfPart(text: string, part: string, apart: boolean): number {
  let words = -1;
  for (let at = text.lastIndexOf(part); part && at >= 0; at = at === 0 ? -1 : text.lastIndexOf(part, at - 1)) {
    const [before, after] = [text.slice(0, at).trimEnd(), text.slice(at + part.length).trimStart()];
    if ((before === "" || before.endsWith(",")) && (after === "" || after === "." || after.startsWith(","))) return at;
    if (!/[\p{L}\p{N}]$/u.test(text.slice(0, at)) && !/^[\p{L}\p{N}]/u.test(text.slice(at + part.length))) words = at;
  }
  return apart ? -1 : words;
}

/** A text without its weights. */
const bare = (text: string) => text.replace(/\(([^()]*):[\d.]+\)/g, "$1");
const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Where a text says one of these, as `[from, to]`. Whoever edits a text changes its weights too, or takes them away, so any weight will do,
 * and it belongs to what is found. The longest one counts, or its rest would stay behind.
 */
function findPart(text: string, forms: readonly string[], apart: boolean): [number, number] | null {
  for (const form of [...new Set(forms.filter(Boolean))].sort((one, other) => bare(other).length - bare(one).length)) {
    const exact = placeOfPart(text, form, apart);
    if (exact >= 0 && form !== bare(form)) return [exact, exact + form.length];
    const group = new RegExp(`\\(${literal(bare(form))}:[\\d.]+\\)`).exec(text);
    if (group) return [group.index, group.index + group[0].length];
    // "a (photograph:1.4) of": a weight on only some of the words.
    const inside = form.split(/\(([^()]*):[\d.]+\)/);
    const some = inside.length > 1 && inside.some((each, at) => at % 2 === 0 && each) ? new RegExp(inside.map((each, at) => (at % 2 ? `(?:\\(${literal(each)}:[\\d.]+\\)|${literal(each)})` : literal(each))).join("")).exec(text) : null;
    if (some && placeOfPart(text, some[0], apart) === some.index) return [some.index, some.index + some[0].length];
    const plain = placeOfPart(text, bare(form), apart);
    if (plain >= 0) return [plain, plain + bare(form).length];
  }
  return null;
}

/** Takes what changed between two choices into a text that the user wrote. Everything else in it stays. `others` are further ways in which the same parts can be put there. */
export function revise(text: string, before: Parts, after: Parts, ...others: Parts[]): string {
  let next = text;
  const all = new Map(after);
  const more = others.map((each) => new Map(each));
  for (const [at, [name, was]] of before.entries()) {
    const apart = APART.has(name);
    let is = all.get(name) ?? "";
    if (was === is) continue;
    const found = was ? findPart(next, [was, ...more.map((each) => each.get(name) ?? "")], apart) : null;
    if (found) {
      const [old, back] = [next.slice(...found), next.slice(found[1])];
      let front = next.slice(0, found[0]);
      // "in a red coat" is part of a sentence, which goes on with "wearing …".
      if (name === "clothing" && is) {
        if (/^(?:wearing|in|with) /.test(old) && !/^(?:wearing|in|with) /.test(is)) is = `wearing ${is}`;
        else if (/^(?:wearing|in|with) /.test(is) && front.endsWith("wearing ")) front = front.slice(0, -"wearing ".length);
      }
      // No weight inside another one.
      if (front.lastIndexOf("(") > front.lastIndexOf(")")) is = bare(is);
      next = is ? front + is + back : back.startsWith(", ") ? front + back.slice(2) : front.endsWith(", ") ? front.slice(0, -2) + back : front + back;
    } else if (name !== "again" && is && bare(was) !== bare(is) && !findPart(next, [is], apart)) next = at === 0 ? `${is}, ${next}` : `${next.trimEnd().replace(/[.,]$/, "")}, ${is}.`; // another weight alone says nothing new
  }
  return next.trim();
}

/** Which picture a look was taken from. It is kept with every photograph made from it. */
export type Reference = { model: number; image: number } | { photo: string } | { preset: string } | { template: string };

export function readReference(value: unknown): Reference | null {
  if (typeof value !== "object" || value === null) return null;
  const { model, image, photo, preset, template } = value as Record<string, unknown>;
  if (Number.isSafeInteger(model) && Number.isSafeInteger(image) && Number(model) > 0 && Number(image) > 0) return { model: Number(model), image: Number(image) };
  if (typeof photo === "string" && /^[0-9a-f]{64}$/.test(photo)) return { photo };
  if (typeof preset === "string" && /^(?:[a-z]{1,20}|[a-z][a-z0-9-]{0,40}\/\d{1,12})$/.test(preset)) return { preset };
  return typeof template === "string" && /^[0-9a-f-]{36}$/.test(template) ? { template } : null;
}

/** For invented characters: shorter, because every word takes weight from the others. */
const INVENTED_NEGATIVE = "blurry, low resolution, distorted anatomy, malformed hands, extra fingers, duplicate person, distorted face, plastic skin, airbrushed, watermark, text, painting";
/** One list out of several, with nothing in it twice. What is there again stays where it is last, so that "child, teenager, underage" stays together. */
const once = (lists: readonly (string | undefined)[]) => [...new Set(lists.flatMap((each) => (each ? each.split(", ") : [])).reverse())].reverse().join(", ");
const inventedNegative = (look: Look, profile: Profile, weighted: boolean) => {
  const camera = cameraOf(look);
  const more = [camera === "full-body" ? "close-up, portrait, half-body, cropped legs, cut off at the knees, feet out of frame" : FAR.has(camera) ? "close-up" : "", CAMERA[camera]?.negative, styleOf(look.style).negative];
  return `${once([characterNegative(profile, { expression: look.expression, close: CLOSE.has(camera), weighted }), INVENTED_NEGATIVE, ADULT, ...more])}.`;
};

/** Everyone here is an adult, and an invented character says so in both directions. */
export const ADULT = "child, teenager, underage";
export const automaticNegative = (look: Look, invented: boolean) => {
  const style = styleOf(look.style);
  const more = [invented ? ADULT : undefined, (CAMERA[look.camera] ?? CAMERA[style.camera ?? "professional"]).negative, style.negative].filter(Boolean);
  return more.length > 0 ? `${DEFAULT_NEGATIVE.slice(0, -1)}, ${more.join(", ")}.` : DEFAULT_NEGATIVE;
};

// ---------- A woman ----------

/** For every LoRA without a tested or recommended strength of its own. */
export const DEFAULT_STRENGTH = 0.7;

/** One LoRA file that shows her. */
export interface WomanLora {
  sha256: string;
  name: string;
  family: Family;
  /** Who made it: this studio, its page on Civitai, or the user added it. */
  origin: "trained" | "published" | "added";
  strength: number;
  /** Where the strength comes from. */
  why: string;
  /** Words from the training, the file or its page, never guessed. Then the color of her hair, if it is known. */
  words: string[];
  /** "red hair", as most of her photographs show it. A LoRA alone can lose it in a long prompt. */
  hair?: string | null;
}

/** The words that the LoRA itself was made for. */
export const triggersOf = ({ words, hair }: Pick<WomanLora, "words" | "hair">) => words.filter((word) => word !== hair);

const HAIR: [family: string, pattern: RegExp][] = [["red", /\b(?:red|auburn|copper\w*|ginger|strawberry)\b|reddish/i], ["blonde", /blond|golden|platinum/i], ["dark brown", /dark (?:chocolate )?brown|deep brown|brunette/i], ["black", /black|raven/i], ["brown", /brown|chestnut|caramel/i], ["gray", /gr[ae]y|silver|white/i]];
const FEWEST = 3;
/** The color that most of her photographs agree on. Null while there are too few of them, or no agreement. */
export function hairOf(colors: readonly string[]): string | null {
  const families = colors.flatMap((color) => HAIR.find(([, pattern]) => pattern.test(color))?.[0] ?? []);
  const share = (...names: string[]) => families.filter((family) => names.includes(family)).length / families.length;
  if (families.length < FEWEST) return null;
  const one = HAIR.map(([family]) => family).find((family) => share(family) >= 0.6);
  if (one) return `${one} hair`;
  return share("dark brown", "black") >= 0.6 ? "dark hair" : share("dark brown", "brown") >= 0.6 ? "brown hair" : null;
}

export interface WomanPrefs {
  look: Look;
  improved: boolean;
  /** What a reference photograph or a preset decides, wherever nothing else is chosen. */
  scene: Scene | null;
  /** Which one that is. */
  reference: Reference | null;
  /** The user's own text, instead of the automatic one. */
  prompt: string | null;
  negative: string | null;
  /** The user's own additions, which are said after everything else. */
  custom: string;
  /** LoRAs that add something to the picture and show nobody. Null means automatic. */
  extras: { sha256: string; strength: number }[] | null;
  /** Null means automatic, for all of these. */
  lora: string | null;
  model: string | null;
  strength: number | null;
  ratio: string | null;
  quality: Quality;
  steps: number | null;
  guidance: number | null;
  sampler: string | null;
  seed: number | null;
  /** Keeps the face of her profile picture in new ones. Only for invented characters: a LoRA does that by itself. */
  keep: boolean;
}
export const QUALITIES = { draft: { label: "Draft", steps: 20 }, high: { label: "High", steps: 30 }, best: { label: "Best", steps: 40 } } as const;
export type Quality = keyof typeof QUALITIES;
export const NEW_PREFS: WomanPrefs = { look: AUTO_LOOK, improved: false, scene: null, reference: null, prompt: null, negative: null, custom: "", extras: null, lora: null, model: null, strength: null, ratio: null, quality: "high", steps: null, guidance: null, sampler: null, seed: null, keep: true };

/** A LoRA that shows nobody, from the reviewed list, with what is recommended for it. */
export interface Extra {
  sha256: string;
  name: string;
  family: Family;
  words: string[];
  strength: number;
}

/** Whoever was made in "Create a Woman". She needs no LoRA. */
export const isCreated = (id: string) => id.startsWith("created-");

export interface Woman {
  id: string;
  name: string;
  /** "27, from Belarus", as her page describes the character. */
  about: string | null;
  cover: string | null;
  /** Of an invented character: the picture that new ones keep her face from, and how she looked when it was made, if that is known. */
  portrait: { job: string | null; who: string | null } | null;
  /** Profile pictures that others took the place of, the newest first. */
  earlier: { id: number; at: number; picture: string | null }[];
  /** Her pictures on Civitai that are on this computer. */
  gallery: { model: number; pictures: number } | null;
  /** Her Google Photos album in this studio, with the photographs from it on this computer. */
  album: { id: string; photos: number } | null;
  /** What the user wrote down about her. Null while that is nothing. */
  profile: Profile | null;
  /** What her own page on Civitai says about the character. Only for searching, never for a prompt. */
  page: { age: number | null; country: string | null } | null;
  /** The best one first. Empty while its file is missing or still being downloaded, and for someone who needs none. */
  loras: WomanLora[];
  /** Why she can't be photographed now. */
  problem: string | null;
  favorite: boolean;
  /** Added by the user, rather than found. */
  added: boolean;
  prefs: WomanPrefs;
  /** Looks saved with "Save favorite". */
  looks: Look[];
  /** Finished pictures of her. */
  images: number;
}

/** A LoRA that belongs to nobody yet. */
export interface Candidate {
  sha256: string;
  name: string;
  family: Family;
  words: string[];
  /** A training that ended here, so it is offered by itself. */
  trained: boolean;
  /** She was removed from the studio, and this brings her back. */
  removed: string | null;
}

/** A LoRA on Civitai, as it is shown before anything is downloaded. */
export interface CivitaiOffer {
  modelId: number;
  name: string;
  creator: string;
  about: string | null;
  version: string | null;
  baseModel: string;
  words: string[];
  strength: number | null;
  pictures: number;
  license: string;
  /** Bytes to download, or null when nothing has to be. */
  size: number | null;
  folder: string;
  /** The same file, already on this computer. */
  here: string | null;
  /** The woman who already uses it. */
  already: string | null;
  problem: string | null;
}

export interface WomenState {
  women: Woman[];
  candidates: Candidate[];
  /** Created characters that were taken out, and can come back. */
  removed: { id: string; name: string }[];
  /** LoRAs on this computer that can be added to anybody. */
  extras: Extra[];
  /** What the graphics card is busy with. */
  training: { name: string; step: number; steps: number; secondsLeft: number | null; waiting: number } | null;
  /** Set in a copy that has no graphics card. */
  noGpu: string | null;
  /** Where the pictures are on this computer. */
  folder: string | null;
}

// ---------- The request ----------

const RANKING = [/realvis/i, /juggernaut/i, /realistic[ _-]?stock/i, /yamers|realistic|photo/i, /^sd[_-]?xl[_-]?(base|v10)/i];
const DRAWN = /anime|anima|noob|illustrious|pony|counterfeit|art|ronghua|cartoon|manga|comic/i;
/** Lower is better: photorealistic models first, drawing models last. */
const rank = ({ name, variant }: LocalModel) => {
  const at = RANKING.findIndex((pattern) => pattern.test(name));
  return (at >= 0 ? at : DRAWN.test(name) ? 50 : 20) + (variant === "standard" ? 0 : 100);
};
/** The models that can use a LoRA, the best for photographs first. */
export const modelsForLora = (models: readonly LocalModel[], { family }: { family: Family }) =>
  models.filter((model) => model.available && model.family === family).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));

export interface Setup {
  /** Null for a character without one: then her profile says how she looks. */
  lora: WomanLora | null;
  model: LocalModel;
  models: LocalModel[];
  strength: number;
  ratio: string;
  size: readonly [number, number];
  prompt: string;
  /** The text without the user's changes. */
  automatic: string;
  parts: Parts;
  settings: LocalSettings;
  /** Additions in use, and those that this model could use. */
  extras: (Extra & { automatic: boolean })[];
  usable: Extra[];
  /** The model has no use for things to avoid. */
  negative: boolean;
}

type Person = Pick<Woman, "loras"> & Partial<Pick<Woman, "id" | "profile">>;
const FAMILIES: readonly Family[] = ["sdxl", "flux", "sd1"];

/** Models for somebody without a LoRA: the family with the best photographs that is here. */
export function modelsForNobody(all: readonly LocalModel[]): LocalModel[] {
  const sorted = FAMILIES.map((family) => modelsForLora(all, { family }));
  return sorted.find((models) => models.some((model) => rank(model) < 50)) ?? sorted.find((models) => models.length > 0) ?? [];
}

/** FLUX reads its text with another model, which takes the brackets as they are. */
const weighs = (family: Family) => family !== "flux";

/** Which additions help by themselves, by the choice that they are for. Each one was tried with RealVisXL. */
export const HELPS: { name: RegExp; strength: number; when: (look: Look, profile: Profile) => boolean }[] = [
  { name: /^friendly smile$/i, strength: 1.5, when: ({ expression }) => ["natural-smile", "gentle-smile", "smiling", "friendly"].includes(expression) },
  { name: /^curly hair$/i, strength: 1.5, when: (_, profile) => resolved(profile).hairstyle === "curly" },
];
const extrasFor = (prefs: Pick<WomanPrefs, "look" | "extras">, profile: Profile | null | undefined, invented: boolean, all: readonly Extra[]): (Extra & { automatic: boolean })[] =>
  prefs.extras
    ? prefs.extras.flatMap(({ sha256, strength }) => all.filter((each) => each.sha256 === sha256).map((each) => ({ ...each, strength, automatic: false })))
    : invented && profile
      ? HELPS.filter(({ when }) => when(prefs.look, profile)).flatMap(({ name, strength }) => all.filter((each) => name.test(each.name)).slice(0, 1).map((each) => ({ ...each, strength, automatic: true })))
      : [];
const applied = ({ sha256, name }: Pick<Extra, "sha256" | "name">, strength: number): AppliedLora => ({ sha256, name, strength, modelId: null, versionId: null, versionName: null });

const said = ({ custom }: Pick<WomanPrefs, "custom">) => [custom.trim().replace(/[\s,.]+$/, "")].filter(Boolean);

/** What goes first when a text would be longer than the server takes. Who she is and what the user wrote stay. */
const DISPENSABLE = ["improved", "finish", "composition", "shadows", "work", "manner", "skinDetails", "complexion"];
function fitting(parts: Parts): string {
  let left = parts;
  for (const name of DISPENSABLE) { if (joinParts(left).length <= MAX_PROMPT_LENGTH) break; left = left.filter(([each]) => each !== name); }
  return joinParts(left);
}

/** The shape of a picture from head to toe. */
export const TALL = "9:16";

/** Fills in everything that wasn't chosen. Null when a model is missing, or a LoRA for someone who needs one. */
export function configure(woman: Person, prefs: WomanPrefs, all: readonly LocalModel[], extras: readonly Extra[] = []): Setup | null {
  const invented = isCreated(woman.id ?? "");
  const lora = woman.loras.find(({ sha256 }) => sha256 === prefs.lora) ?? woman.loras.find((each) => modelsForLora(all, each).length > 0) ?? null;
  if (!lora && !invented) return null;
  const models = lora ? modelsForLora(all, lora) : modelsForNobody(all);
  const model = models.find(({ id }) => id === prefs.model) ?? models[0];
  if (!model) return null;
  const preset = PRESETS[model.variant];
  const standard = model.variant === "standard";
  const sizes = sizesFor(model.family, model.variant);
  const nobody = invented && !lora && woman.profile ? woman.profile : null;
  // All of somebody invented needs a taller picture, or her feet are cut off. A size that was chosen stays.
  const wanted = prefs.ratio ?? (nobody && cameraOf(prefs.look) === "full-body" ? TALL : (styleOf(prefs.look.style).ratio ?? "2:3"));
  const ratio = wanted in sizes ? wanted : nearestRatio(wanted, Object.keys(sizes)) ?? Object.keys(sizes)[0];
  const usable = extras.filter(({ family }) => family === model.family);
  const more = extrasFor(prefs, woman.profile, invented && !lora, usable);
  const added = [...more.flatMap(({ words }) => words), ...said(prefs)];
  const weighted = weighs(model.family);
  const parts = nobody ? inventedParts(prefs.look, prefs.improved, prefs.scene, nobody, added, weighted) : promptParts(lora?.words ?? [], prefs.look, prefs.improved, prefs.scene, woman.profile, added);
  const strength = prefs.strength ?? lora?.strength ?? DEFAULT_STRENGTH;
  const automatic = fitting(parts);
  const loras = [...(lora ? [applied(lora, strength)] : []), ...more.map((each) => applied(each, each.strength))];
  return {
    lora, model, models, strength, ratio, size: sizes[ratio], automatic, parts, extras: more, usable, negative: preset.negative,
    prompt: prefs.prompt?.trim() || automatic,
    settings: {
      ...settingsFor(model.variant),
      negativePrompt: prefs.negative ?? (nobody ? inventedNegative(prefs.look, nobody, weighted) : automaticNegative(prefs.look, invented)),
      steps: prefs.steps ?? (standard ? QUALITIES[prefs.quality].steps : preset.steps),
      guidance: prefs.guidance ?? (standard ? 6.5 : preset.guidance),
      ...(prefs.sampler && preset.samplers.includes(prefs.sampler) && { sampler: prefs.sampler }),
      seed: prefs.seed,
      ...(loras.length > 0 && { loras }),
      ...(nobody && standard && model.family === "sdxl" && {
        face: {
          prompt: faceWords(nobody, { expression: prefs.look.expression, mood: moodWords(moodOf(prefs.look, prefs.scene), prefs.look.expression, weighted), light: parts.find(([name]) => name === "lighting")?.[1] ?? "", weighted }),
          negative: `${once([characterNegative(nobody, { expression: prefs.look.expression, close: true }), INVENTED_NEGATIVE, ADULT])}.`,
          who: faceOf(nobody),
          seed: prefs.keep ? Math.floor(chance(woman.id ?? "") * 2 ** 32) : null,
          keep: prefs.keep,
        },
      }),
    },
  };
}

/** Says so when the chosen model is gone and another one takes its place. */
export const replacedModel = (prefs: Pick<WomanPrefs, "model">, setup: Pick<Setup, "models" | "model"> | null): string | null =>
  setup && prefs.model && !setup.models.some(({ id }) => id === prefs.model) ? `The model that was chosen for her isn’t available, or doesn’t go with her LoRA. ${setup.model.name} is used instead.` : null;

export const requestFor = (woman: Pick<Woman, "id">, prefs: WomanPrefs, { model, prompt, ratio, settings }: Setup): JobInput => ({ mode: "local", model: model.id, prompt, aspectRatio: ratio, settings, woman: { id: woman.id, look: prefs.look, ...(prefs.reference && { reference: prefs.reference }) } });

/** Whom a text is about: her profile, before and after, and the additions that can be used. */
export interface About {
  profile?: Profile | null;
  next?: Profile | null;
  extras?: readonly Extra[];
  invented?: boolean;
  /** What the model in use belongs to. */
  family?: Family;
}

/** What earlier releases said in other words. */
const partsBefore = (profile: Profile): Parts => [["tint", skinBefore(profile)], ["eyes", eyesBefore(profile)], ["feet", "legs and shoes on the floor visible"]];

/** One choice changed, or something about her. A text of the user's own gets the change too, and everything else in it stays. */
export function change(prefs: WomanPrefs, words: readonly string[], next: Partial<Pick<WomanPrefs, "look" | "improved" | "scene" | "extras" | "custom">>, about: About = {}): WomanPrefs {
  const changed = { ...prefs, ...next };
  if (!prefs.prompt) return changed;
  const { profile = null, next: after = profile, extras = [], invented = false, family = /:\d\.\d+\)/.test(prefs.prompt) ? "sdxl" : "flux" } = about; // a text without weights gets none
  const weighted = weighs(family);
  const nobody = invented && words.length === 0;
  const say = (each: WomanPrefs, who: Profile | null, how = weighted) => {
    const added = [...extrasFor(each, who, invented, extras).flatMap((extra) => extra.words), ...said(each)];
    if (!nobody || !who) return promptParts(words, each.look, each.improved, each.scene, who, added);
    const parts = inventedParts(each.look, each.improved, each.scene, who, added, how);
    // Only models with weights get her skin once more at the end, but its weights can have been taken out of a text.
    return how ? parts : parts.map(([name, part]): Parts[number] => [name, name === "again" ? bare(skinAgain(who, true, CLOSE.has(cameraOf(each.look)))) : part]);
  };
  // Who she is, is exchanged first, wherever it stands in a sentence and whatever its weight.
  let text = prefs.prompt;
  if (nobody && profile) {
    const now = after ? skinnedWords(after) : "";
    const who = whoIs(profile);
    for (const own of now === skinnedWords(profile) ? [] : [skinnedWords(profile), skinnedBefore(profile)].filter((each) => each && text.includes(each)).slice(0, 1)) {
      if (!now || !after) text = text.replace(new RegExp(`(?:\\(${literal(own)}:[\\d.]+\\)|${literal(own)}), `), "");
      else {
        // Weights that came with the old color go with it. The user's own ones stay.
        text = text.replace(new RegExp(`\\(${literal(own)}:([\\d.]+)\\), ((?:\\([^()]*\\), )?)\\(${literal(who)}:([\\d.]+)\\)`), (all, her, between, origin) =>
          ownStrengths(profile).some(([one, other]) => one === Number(her) && other === Number(origin)) ? `(${now}:${whoStrength(after)[0]}), ${between}(${who}:${whoStrength(after)[1]})` : all);
        text = text.replace(own, () => now);
      }
    }
    if (!after) text = text.replace(new RegExp(`\\(${literal(whoIs(profile))}:[\\d.]+\\)`), () => whoIs(after));
  }
  text = text.replace(whoIs(profile), () => whoIs(after));
  // Then only the kind of picture in front of it is left to change.
  const ends = (who: Profile | null) => [...(nobody && who ? [whoWords(who, true)[0], whoWords(who, false)[0]] : []), whoIs(who)];
  const opening = (parts: Parts, who: Profile | null) => { const subject = parts.find(([name]) => name === "subject")?.[1] ?? ""; const end = ends(who).find((each) => subject.endsWith(` of ${each}`)); return end ? subject.slice(0, -end.length - 4) : null; };
  const [was, is] = [say(prefs, profile), say(changed, after)];
  const both = opening(was, profile) !== null && opening(is, after) !== null;
  // What was exchanged already isn't looked for again. Where it's missing, the user took it out.
  const has = (parts: Parts, name: string) => parts.some(([each, part]) => each === name && part !== "");
  const exchanged = new Set(["her", "who"].filter((name) => nobody && (both || (has(was, name) && has(is, name)))));
  const open = (parts: Parts, who: Profile | null) => parts.map(([name, part]): Parts[number] => {
    if (exchanged.has(name)) return [name, ""];
    if (both) return [name, name === "subject" ? (opening(parts, who) ?? part) : part];
    return [name, who === after || !["subject", "her", "who"].includes(name) ? part : part.replace(whoIs(profile), () => whoIs(after))];
  });
  const others = nobody && profile ? [promptParts(words, prefs.look, prefs.improved, prefs.scene, profile), say(prefs, profile, !weighted), partsBefore(profile)] : [];
  // Another skin can need other words for the same eyes. Where there are none, the user took them out.
  const eyesIn = (parts: Parts) => parts.find(([name]) => name === "eyes")?.[1] ?? "";
  const kept = nobody && profile && after && eyesIn(was) && resolved(profile).eyes === resolved(after).eyes && !findPart(text, [was, ...others].map(eyesIn), false);
  const wanted = open(is, after).map(([name, part]): Parts[number] => [name, kept && name === "eyes" && part ? eyesIn(was) : part]);
  return { ...changed, prompt: revise(text, open(was, profile), wanted, ...others.map((each) => open(each, profile))) };
}

/** Whether the picture that new ones keep her face from shows her as she is described now. One from before this was written down counts as hers. */
export const isCurrent = ({ portrait, profile }: Pick<Woman, "portrait" | "profile">) => portrait !== null && (portrait.who === null || portrait.who === faceOf(profile));

/** A text that was written about somebody else, with this woman in front. */
export function introduce(prefs: WomanPrefs, words: readonly string[], profile: Profile | null): WomanPrefs {
  if (!prefs.prompt || !profile) return prefs;
  const start = words.join(", ");
  const rest = start && prefs.prompt.startsWith(start) ? prefs.prompt.slice(start.length).replace(/^[\s,]+/, "") : prefs.prompt;
  return { ...prefs, prompt: [...words, ...identityOf(profile), rest].join(", ").slice(0, 2000) };
}

/** What was set for herself, such as in "Edit profile". It stays when a look comes or goes. Steps and the like are only hers if no look brought them. */
export const ownOf = ({ lora, model, strength, quality, extras, custom, reference, steps, guidance, sampler, keep }: WomanPrefs): Partial<WomanPrefs> => ({ keep, extras, custom, lora, model, strength, quality, ...(!reference && { steps, guidance, sampler }) });

/** A text without trigger words and commands for the engine, where they stand between commas. Words inside a sentence stay. */
export function withoutWords(text: string, words: readonly string[]): string {
  const gone = new Set(words.flatMap((word) => word.split(",")).map((word) => word.trim().toLowerCase()).filter(Boolean));
  const plain = text.replace(/\s*<[a-z]+:[^>]*>\s*,?/gi, " ").trim();
  if (gone.size === 0) return plain;
  const parts = plain.split(",");
  const left = parts.filter((part) => !gone.has(part.trim().replace(/\.$/, "").toLowerCase()));
  return left.length === parts.length ? plain : left.join(",").trim();
}

/** The same picture of another woman. Her own LoRA, its strength and her trigger words take the place of the last one's. */
export function forWoman(prefs: WomanPrefs, before: readonly string[], words: readonly string[], own: WomanPrefs = NEW_PREFS): WomanPrefs {
  const [was, is] = [before.join(", "), words.join(", ")];
  const rest = prefs.prompt && withoutWords(was && prefs.prompt.startsWith(was) ? prefs.prompt.slice(was.length).replace(/^[\s,]+/, "") : prefs.prompt, before.filter((word) => !words.includes(word)));
  return { ...prefs, lora: own.lora, model: own.model, strength: own.strength, seed: null, prompt: rest && (is ? `${is}, ${rest}` : rest) };
}

export function readPrefs(value: unknown): WomanPrefs {
  const raw = (typeof value === "object" && value !== null ? value : {}) as Partial<Record<keyof WomanPrefs, unknown>>;
  const text = (each: unknown, limit: number) => (typeof each === "string" && each.trim() ? each.slice(0, limit) : null);
  const number = (each: unknown, low: number, high: number, whole = false) => (typeof each === "number" && each >= low && each <= high && (!whole || Number.isInteger(each)) ? each : null);
  return {
    look: readLook(raw.look),
    improved: raw.improved === true,
    scene: readScene(raw.scene),
    reference: readReference(raw.reference),
    prompt: text(raw.prompt, 2000),
    negative: typeof raw.negative === "string" ? raw.negative.slice(0, 2000) : null, // empty means: avoid nothing
    custom: text(raw.custom, 500) ?? "",
    extras: Array.isArray(raw.extras) ? (raw.extras as { sha256?: unknown; strength?: unknown }[]).flatMap((each) => (typeof each?.sha256 === "string" && /^[0-9a-f]{64}$/.test(each.sha256) && number(each.strength, 0.05, 2) !== null ? [{ sha256: each.sha256, strength: each.strength as number }] : [])).slice(0, 4) : null,
    lora: text(raw.lora, 64),
    model: text(raw.model, 200),
    strength: number(raw.strength, 0.05, 2),
    ratio: text(raw.ratio, 5),
    quality: typeof raw.quality === "string" && Object.hasOwn(QUALITIES, raw.quality) ? (raw.quality as Quality) : "high",
    steps: number(raw.steps, 1, 60, true),
    guidance: number(raw.guidance, 1, 20),
    sampler: text(raw.sampler, 40),
    seed: number(raw.seed, 0, 4294967295, true),
    keep: raw.keep !== false,
  };
}

// ---------- Random looks ----------

type Random = () => number;
const one = <T,>(all: readonly T[], random: Random): T => all[Math.floor(random() * all.length)];
const both = <T,>(all: readonly T[], some: readonly T[] | undefined) => {
  const left = some ? all.filter((each) => some.includes(each)) : all;
  return left.length > 0 ? left : all;
};
/** Never the one that is there already, unless there is no other. */
const other = <T,>(all: readonly T[], now: T, random: Random) => one(all.length > 1 ? all.filter((each) => each !== now) : all, random);
const places = Object.keys(LOCATION) as Location[];
const placeOf = (look: Look) => (look.location in LOCATION ? (look.location as Location) : styleOf(look.style).location);

/** Clothes that go with the place and the style. */
export function randomOutfit(look: Look, random: Random = Math.random): Look {
  const place = placeOf(look);
  return { ...look, clothing: other(both(place ? FITS[place].outfits : (Object.keys(CLOTHING) as Clothing[]), styleOf(look.style).outfits), look.clothing as Clothing, random) };
}

/** A place that goes with the clothes and the style. Light that doesn't exist there goes back to automatic. */
export function randomLocation(look: Look, random: Random = Math.random): Look {
  const { outfits, ...style } = styleOf(look.style);
  void outfits;
  const clothing = look.clothing === "auto" ? style.clothing : (look.clothing as Clothing);
  const location = other(both(places.filter((each) => !clothing || FITS[each].outfits.includes(clothing)), style.places), look.location as Location, random);
  return { ...look, location, lighting: look.lighting === "auto" || FITS[location].lights.includes(look.lighting as Lighting) ? look.lighting : "auto" };
}

/** Another style, which then decides what the other choices don't. */
export const randomStyle = (look: Look, random: Random = Math.random): Look => ({ ...look, style: other((Object.keys(STYLES) as StyleId[]).filter((id) => id !== "auto"), look.style, random) });

/** A portrait of herself: everyday clothes, a calm background and flattering light, so that she is what is seen. */
export function portrait(random: Random = Math.random): Partial<Look> {
  const inside = random() < 0.4; // half of her, so that her clothes and her build are seen as well
  return {
    style: inside ? "professional" : "hyperrealistic", camera: "half-body", location: "auto",
    clothing: one(["elegant-dress", "casual", "jeans", "suit", ...(inside ? [] : (["summer-dress"] as const))], random),
    background: one(inside ? ["plain", "dark", "blurred"] : ["blurred", "greenery", "architecture", "city-lights"], random),
    lighting: inside ? "studio" : one(["daylight", "golden-hour", "cinematic"], random),
  };
}

/** Style, place, clothes and light that go together. */
export function surprise(look: Look, random: Random = Math.random): Look {
  const { style } = randomStyle(look, random);
  const wanted = styleOf(style);
  const location = other(both(places, wanted.places), look.location as Location, random);
  return { ...AUTO_LOOK, style, location, clothing: one(both(FITS[location].outfits, wanted.outfits), random), lighting: one(both(FITS[location].lights, wanted.lights), random) };
}

