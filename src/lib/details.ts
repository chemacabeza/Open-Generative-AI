/**
 * The finer points of how a character looks. Nothing has to be said about any of them: "auto" adds nothing to a prompt,
 * so whoever was made before they existed stays exactly as she was. An option without a text is the usual case, which needs no words either.
 */
interface Option {
  label: string;
  /** What it adds to the prompt. */
  text: string;
  dot?: string;
}
type Row = [label: string, text: string, often: number, dot?: string];
const options = <K extends string>(all: Record<K, Row>) => Object.fromEntries((Object.entries(all) as [K, Row][]).map(([key, [label, text, often, dot]]) => [key, { label, text, often, ...(dot && { dot }) }])) as Record<K, Option & { often: number }>;

export const DETAILS = {
  proportions: options({ balanced: ["Balanced", "", 6], "long-legs": ["Long legs", "long legs", 2], "long-torso": ["Long torso", "long torso", 1], "broad-shoulders": ["Broad shoulders", "broad shoulders", 1], "narrow-shoulders": ["Narrow shoulders", "narrow shoulders", 1], "wide-hips": ["Wide hips", "wide hips", 1], petite: ["Petite frame", "petite frame", 1] }),
  posture: options({ natural: ["Natural", "", 5], upright: ["Upright", "upright posture", 2], relaxed: ["Relaxed", "relaxed posture", 2], poised: ["Poised", "graceful poised posture", 2], confident: ["Confident", "confident posture with the shoulders back", 1] }),
  eyeShape: options({ almond: ["Almond", "almond-shaped eyes", 4], round: ["Round", "large round eyes", 2], hooded: ["Hooded", "hooded eyelids", 2], monolid: ["Monolid", "monolid eyes", 1], upturned: ["Upturned", "upturned eyes", 1], downturned: ["Downturned", "slightly downturned eyes", 1], "deep-set": ["Deep-set", "deep-set eyes", 1] }),
  nose: options({ natural: ["Natural", "", 5], straight: ["Straight", "straight nose", 2], button: ["Button", "small button nose", 2], aquiline: ["Aquiline", "prominent aquiline nose", 1], upturned: ["Upturned", "slightly upturned nose", 1], wide: ["Wide", "wide nose", 1], narrow: ["Narrow", "narrow nose", 1], rounded: ["Rounded", "soft rounded nose", 1] }),
  cheekbones: options({ natural: ["Natural", "", 6], soft: ["Soft", "soft cheekbones", 2], high: ["High", "high cheekbones", 2], defined: ["Defined", "sharply defined cheekbones", 1] }),
  jawline: options({ natural: ["Natural", "", 6], soft: ["Soft", "soft jawline", 2], defined: ["Defined", "defined jawline", 2], angular: ["Angular", "strong angular jawline", 1], tapered: ["Tapered", "narrow tapered chin", 1] }),
  freckles: options({ none: ["None", "", 7], subtle: ["Subtle", "subtle freckles on the nose and cheeks", 2], many: ["Many", "many freckles across the face", 1] }),
  dimples: options({ none: ["None", "", 7], cheeks: ["In her cheeks", "dimples in the cheeks", 2], chin: ["In her chin", "small cleft in the chin", 1] }),
  marks: options({ none: ["None", "", 7], lip: ["Above her lip", "small beauty mark above the lip", 1], cheek: ["On her cheek", "small beauty mark on the cheek", 1], eye: ["Below her eye", "small beauty mark below the eye", 1], several: ["Several", "a few small beauty marks on the face", 1] }),
  hairTexture: options({ natural: ["Natural", "", 5], fine: ["Fine", "fine delicate hair strands", 1], thick: ["Thick", "thick dense hair", 2], silky: ["Silky", "silky glossy hair", 2], coarse: ["Coarse", "coarse textured hair", 1] }),
  volume: options({ natural: ["Natural", "", 5], sleek: ["Sleek", "sleek flat hair", 1], full: ["Full", "full-bodied hair", 2], voluminous: ["Very full", "very voluminous hair", 1] }),
  highlights: options({ none: ["None", "", 7], subtle: ["Subtle", "subtle lighter highlights in the hair", 2], caramel: ["Caramel", "caramel highlights in the hair", 1, "#b9793f"], honey: ["Honey", "honey blonde highlights in the hair", 1, "#d9a851"], copper: ["Copper", "copper highlights in the hair", 1, "#b05a2c"], balayage: ["Balayage", "balayage hair that is lighter towards the ends", 1], silver: ["Silver strands", "a few silver strands in the hair", 1, "#b9bcc2"] }),
  parting: options({ natural: ["Natural", "", 5], middle: ["Middle", "middle parting", 2], left: ["Left side", "side parting on the left", 1], right: ["Right side", "side parting on the right", 1], deep: ["Deep side", "deep side parting", 1] }),
  tone: options({ true: ["As the color", "", 6], lighter: ["A little lighter", "slightly lighter skin tone", 1], deeper: ["A little deeper", "slightly deeper skin tone", 1], sunkissed: ["Sun-kissed", "sun-kissed skin tone", 1] }),
  undertone: options({ neutral: ["Neutral", "", 4, "#d8b395"], warm: ["Warm", "warm golden undertone", 3, "#dca268"], cool: ["Cool", "cool rosy undertone", 2, "#d9a3a1"], olive: ["Olive", "olive undertone", 1, "#b39a66"] }),
  skinTexture: options({ natural: ["Natural", "", 6], smooth: ["Smooth", "smooth skin", 2], pores: ["Visible pores", "visible skin pores", 2], mature: ["Mature", "mature skin texture", 1] }),
  complexion: options({ even: ["Even", "", 5], clear: ["Clear", "clear complexion", 2], radiant: ["Radiant", "radiant dewy complexion", 2], rosy: ["Rosy", "rosy cheeks", 2], matte: ["Matte", "matte complexion", 1] }),
  skinDetails: options({ none: ["Nothing special", "", 6], "laugh-lines": ["Laugh lines", "faint laugh lines", 1], "fine-lines": ["Fine lines", "fine lines around the eyes", 1], redness: ["Slight redness", "slight natural redness of the skin", 1], imperfections: ["Small imperfections", "small natural skin imperfections", 1], scar: ["Small scar", "tiny faint scar on the eyebrow", 0] }),
} as const satisfies Record<string, Record<string, Option & { often: number }>>;

export type Detail = keyof typeof DETAILS;
export type Details = Record<Detail, string>;
export const DETAIL_NAMES = Object.keys(DETAILS) as Detail[];
export const NO_DETAILS = Object.fromEntries(DETAIL_NAMES.map((each) => [each, "auto"])) as Details;
export const DETAIL_LABEL: Record<Detail, string> = {
  proportions: "Body proportions", posture: "Posture", eyeShape: "Eye shape", nose: "Nose shape", cheekbones: "Cheekbones", jawline: "Jawline", freckles: "Freckles", dimples: "Dimples", marks: "Beauty marks",
  hairTexture: "Hair texture", volume: "Hair volume", highlights: "Highlights", parting: "Parting", tone: "Skin tone", undertone: "Undertone", skinTexture: "Skin texture", complexion: "Complexion", skinDetails: "Natural skin details",
};
/** What a word means that isn't clear by itself. */
export const DETAIL_HINT: Partial<Record<Detail, string>> = {
  tone: "A shade lighter or deeper within the skin color above.", undertone: "The hue below the surface: warm is golden, cool is rosy.", complexion: "How even, fresh or shiny her skin looks.", skinTexture: "How much of the surface can be seen from close up.",
  proportions: "How her legs, shoulders and hips relate. It shows when more than her face is in the picture.", parting: "Seen from her side.", highlights: "Strands in another color.",
};
export const BODY_DETAILS: readonly Detail[] = ["proportions", "posture"];
export const FACE_DETAILS: readonly Detail[] = ["eyeShape", "nose", "cheekbones", "jawline", "freckles", "dimples", "marks"];
export const HAIR_DETAILS: readonly Detail[] = ["hairTexture", "volume", "highlights", "parting"];
export const SKIN_DETAILS: readonly Detail[] = ["tone", "undertone", "skinTexture", "complexion", "skinDetails"];

type Random = () => number;
export const detailOf = (detail: Detail, key: string): (Option & { often: number }) | undefined => (Object.hasOwn(DETAILS[detail], key) ? (DETAILS[detail] as Record<string, Option & { often: number }>)[key] : undefined);
/** The usual case of each, which can't contradict anything. */
export const usualOf = (detail: Detail) => Object.keys(DETAILS[detail])[0];

/** What is known about the rest of her. Null where nothing is. */
export interface Rest {
  age: number | null;
  height: number | null;
  hair: string | null;
  length: string | null;
  hairstyle: string | null;
  body: string | null;
}
const LIGHT = ["gray", "white", "platinum"];
/** Why an option doesn't go with the rest of her, or null. */
export function against(detail: Detail, key: string, { age, height, hair, length, hairstyle, body }: Rest): string | null {
  const now = `${detail}/${key}`;
  if (detail === "highlights" && key !== "none" && LIGHT.includes(hair ?? "")) return "Highlights don’t show in hair that is this light.";
  if (now === "highlights/honey" && hair === "blonde") return "Honey highlights don’t show in golden blonde hair.";
  if (now === "highlights/copper" && (hair === "red" || hair === "auburn")) return "Copper highlights don’t show in red hair.";
  if (now === "highlights/silver" && age !== null && age < 35) return "Silver strands are for women from 35.";
  if (now === "highlights/balayage" && (length === "pixie" || length === "short")) return "Balayage needs longer hair.";
  if (detail === "parting" && key !== "natural" && (length === "pixie" || hairstyle === "slicked" || hairstyle === "bangs")) return "This hairstyle has no parting.";
  if (detail === "volume" && (key === "full" || key === "voluminous") && hairstyle === "slicked") return "Slicked-back hair lies flat.";
  if (now === "volume/sleek" && (hairstyle === "curly" || hairstyle === "coily")) return "Curls don’t lie flat.";
  if (now === "hairTexture/coarse" && hairstyle === "slicked") return "Slicked-back hair is smooth.";
  if (now === "skinTexture/smooth" && age !== null && age >= 60) return "Skin isn’t smooth anymore at this age.";
  if (now === "skinTexture/mature" && age !== null && age < 45) return "Mature skin is for women from 45.";
  if (now === "skinDetails/laugh-lines" && age !== null && age < 30) return "Laugh lines are for women from 30.";
  if (now === "skinDetails/fine-lines" && age !== null && age < 35) return "Fine lines are for women from 35.";
  if (now === "proportions/petite" && ((height !== null && height > 168) || body === "plus-size" || body === "muscular")) return "A petite frame doesn’t go with her height or build.";
  if (now === "proportions/wide-hips" && body === "slim") return "Wide hips don’t go with a slim build.";
  return null;
}

/** What is said about each. Empty when it is open, usual, or contradicts something else. */
export const detailTexts = (details: Details, rest: Rest): Record<Detail, string> =>
  Object.fromEntries(DETAIL_NAMES.map((each) => [each, details[each] === "auto" || against(each, details[each], rest) ? "" : (detailOf(each, details[each])?.text ?? "")])) as Record<Detail, string>;

/** One that goes with the rest of her. The usual ones come up more often, so that nobody is a collection of oddities. */
export function pickDetail(detail: Detail, rest: Rest, random: Random): string {
  const all = Object.entries(DETAILS[detail] as Record<string, { often: number }>).filter(([key, { often }]) => often > 0 && !against(detail, key, rest));
  let left = random() * all.reduce((sum, [, { often }]) => sum + often, 0);
  return (all.find(([, { often }]) => (left -= often) < 0) ?? all[0])[0];
}
export const readDetails = (value: unknown): Details => {
  const raw = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  return Object.fromEntries(DETAIL_NAMES.map((each) => [each, typeof raw[each] === "string" && detailOf(each, raw[each]) ? raw[each] : "auto"])) as Details;
};
