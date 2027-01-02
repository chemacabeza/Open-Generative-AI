import { BODY_DETAILS, DETAIL_NAMES, FACE_DETAILS, HAIR_DETAILS, SKIN_DETAILS } from "./details";
import { CROPPED, profileParts, resolved, TIED, TRAIT_NAMES, article, whoIs, type Profile, type Trait } from "./profile";

/**
 * The words that make a model paint an invented character as her profile describes her.
 * All of it was tried with RealVisXL on fixed seeds. Without help, that model paints young women older and old women younger, and turns amber or green eyes brown.
 */

/** "(golden amber eyes:1.3)": the engine pays more attention to it. Only for models that read their text with CLIP. */
export const stress = (text: string, weight: number) => (text && weight !== 1 ? `(${text.replace(/[()]/g, "")}:${weight})` : text);

/** For who she is, in front of everything else. */
const WHO = 1.15;

const DECADES = ["", "", "twenties", "thirties", "forties", "fifties", "sixties", "seventies", "eighties", "nineties"];
const part = (age: number) => (age % 10 < 4 ? "early" : age % 10 < 7 ? "mid" : "late");
/** How an age shows in a face, and what would show another one. */
export function ageWords(age: number | null): { look: string; avoid: string } {
  if (age === null) return { look: "", avoid: "" };
  const years = age < 20 ? "young adult" : `in her ${part(age)}${part(age) === "mid" ? "-" : " "}${DECADES[Math.floor(age / 10)]}`;
  if (age < 30) return { look: `young adult face${age < 20 ? "" : ` ${years}`}, smooth firm skin`, avoid: "middle-aged, mature face, wrinkles" };
  if (age < 40) return { look: `face ${years}`, avoid: "teenager, elderly, deep wrinkles" };
  if (age < 50) return { look: `face ${years}, faint fine lines`, avoid: "young girl, elderly" };
  if (age < 60) return { look: `mature middle-aged face ${years}, visible fine lines and wrinkles around the eyes and mouth`, avoid: "young woman, smooth flawless skin" };
  if (age < 70) return { look: `senior woman's face ${years}, natural wrinkles, crow's feet`, avoid: "young woman, smooth flawless skin" };
  return { look: age < 80 ? `elderly woman ${years}, natural wrinkles, soft skin` : `very elderly face ${years}, deep natural wrinkles, soft aged skin`, avoid: age < 80 ? "young woman" : "young woman, middle-aged, smooth flawless skin" };
}

/** The model makes women around fifty younger. The oldest ones it ages by itself. */
const AGE_WEIGHT = (age: number | null) => (age === null || age >= 70 ? 1 : age >= 45 && age < 60 ? 1.2 : 1.1);

/** How much a color needs to be stressed before it is painted, and what comes instead of it without that. */
const EYES: Record<string, [weight: number, avoid: string, text?: string]> = {
  brown: [1.1, "blue eyes, green eyes"], "dark-brown": [1.1, "blue eyes, light eyes"], hazel: [1.35, "blue eyes, (dark brown eyes:1.4), (green eyes:1.1)", "light hazel eyes, golden-brown irises with green"], amber: [1.35, "(green eyes:1.3), (dark brown eyes:1.3), (red eyes:1.2)", "light golden amber eyes, honey-yellow irises"],
  green: [1.35, "brown eyes, dark eyes, green eyeshadow", "green eyes, green irises"], blue: [1.15, "brown eyes"], gray: [1.2, "brown eyes"],
};
/** On light skin models make hazel green, on darker skin brown. */
const EYES_ON_LIGHT: typeof EYES = { hazel: [1.3, "blue eyes, (dark brown eyes:1.3), (green eyes:1.2)", "light hazel eyes, golden-brown irises"] };
const LIGHT = new Set(["porcelain", "fair", "light", "beige"]);
const eyesOf = ({ eyes, skin }: ReturnType<typeof resolved>) => (LIGHT.has(skin ?? "") ? EYES_ON_LIGHT[eyes ?? ""] : undefined) ?? EYES[eyes ?? ""];
const HAIR: Record<string, [weight: number, avoid: string]> = {
  black: [1.3, "brown hair, blonde hair, gray hair, highlights"], "dark-brown": [1.1, "black hair, blonde hair"], brown: [1.1, "black hair, blonde hair"], "light-brown": [1.15, "black hair"], "dark-blonde": [1.15, "gray hair, black hair"], blonde: [1.15, "brown hair"],
  platinum: [1.2, "brown hair, dark roots"], auburn: [1.2, "black hair, blonde hair"], red: [1.2, "black hair, brown hair, blonde hair"], gray: [1.3, "black hair, brown hair, blonde hair, dark hair"], white: [1.2, "black hair, brown hair, gray hair"],
};
const LENGTH: Record<string, string> = { pixie: "long hair", short: "long hair", bob: "long hair, shoulder-length hair", shoulder: "", long: "short hair", "very-long": "short hair" };
const SHORT = new Set(["pixie", "short", "bob"]);
const STYLE: Record<string, string> = { straight: "curly hair", wavy: "", curly: "straight hair", coily: "straight hair", ponytail: "loose hair", bun: "loose hair", braid: "", slicked: "" };
const BODY: Record<string, [weight: number, avoid: string]> = { slim: [1.1, "overweight"], athletic: [1.1, ""], average: [1.1, ""], curvy: [1.2, "skinny"], "plus-size": [1.3, "slim, skinny"], muscular: [1.25, "skinny"] };
/**
 * What a model paints instead is avoided with weights, because a nationality asks for it in every other word.
 * "A dark-skinned woman" has to be avoided as a whole. The same the other way around makes dark faces paler, so it isn't done there.
 */
const NOT_DARK = "(a dark-skinned woman:1.5), (dark skin:1.4), (brown skin:1.4), (black skin:1.4)";
const NOT_DARKER = "(a dark-skinned woman:1.5), (dark skin:1.3), (brown skin:1.3), (black skin:1.3)";
const NOT_LIGHT = "(pale skin:1.4), (light skin:1.4), (fair skin:1.4), (white skin:1.4), (pale face:1.4)";
const SKIN: Record<string, [weight: number, avoid: string, text?: string]> = {
  porcelain: [1.25, `${NOT_DARK}, (tanned skin:1.4)`], fair: [1.25, `${NOT_DARK}, (tanned skin:1.4)`], light: [1.2, NOT_DARK], beige: [1.3, `${NOT_DARKER}, pale skin`, "light medium beige skin"], olive: [1.3, `${NOT_DARKER}, (pale skin:1.1), (white skin:1.1)`, "light tan olive skin"],
  tan: [1.2, "pale skin, black skin"], brown: [1.25, "(pale skin:1.3), (light skin:1.3), (white skin:1.3)"], "dark-brown": [1.3, NOT_LIGHT], deep: [1.4, NOT_LIGHT, "very dark deep ebony skin"],
};
/** Moods that a model paints as an ordinary face when they are only named. */
const MOODS: Record<string, number> = { laughing: 1.2, sad: 1.3, thoughtful: 1.3, shy: 1.3, surprised: 1.25, mysterious: 1.25 };
export const moodWords = (text: string, expression: string, weighted: boolean) => (weighted ? stress(text, MOODS[expression] ?? 1) : text);
const CHEERFUL = new Set(["cheerful", "playful", "warm"]);
const GRAVE = new Set(["serious", "mysterious", "shy"]);
const SMILES = new Set(["natural-smile", "gentle-smile", "smiling", "happy", "laughing", "friendly"]);
const SOLEMN = new Set(["serious", "sad"]);

/** What contradicts something else, or can't be seen, isn't said. The profile itself stays as it is. */
export function consistent(profile: Profile, { expression }: { expression: string }): Profile {
  const found = resolved(profile);
  const traits = { ...profile.traits };
  if (TIED.includes(found.hairstyle ?? "") && CROPPED.includes(found.length ?? "")) traits.hairstyle = "straight";
  const fights = SMILES.has(expression) ? GRAVE : SOLEMN.has(expression) ? CHEERFUL : null;
  return { ...profile, traits, personality: profile.personality.filter((each) => !fights?.has(each)) };
}

/**
 * Models take a skin color from the nationality unless it is said of the woman herself, before anything about where she is from.
 * "Dark brown skin" further on loses against "a Portuguese woman", whatever its weight: every word colors the ones after it.
 * So all about her skin comes first, where she is from follows with very little, and the end says her skin once more.
 */
const SKINNED: Record<string, string> = { porcelain: "pale-skinned", fair: "very fair-skinned", light: "fair-skinned", beige: "light beige-skinned", olive: "light tan-skinned", tan: "tan-skinned", brown: "brown-skinned", "dark-brown": "dark-skinned", deep: "very dark-skinned" };
/** The further a skin is from what a model expects, the more it takes. */
const HER: Record<string, number> = { porcelain: 1.3, fair: 1.3, "dark-brown": 1.35, deep: 1.45 };
const ORIGIN = 0.2;
const DARK = new Set(["brown", "dark-brown", "deep"]);
/** Hair that models darken on dark skin. */
const BRIGHT = new Set(["light-brown", "dark-blonde", "blonde", "platinum", "auburn", "red"]);

/** "a dark-skinned woman": what stands in front of who she is. Empty while nothing is known about her skin. */
export const skinnedWords = (profile: Profile) => { const skinned = SKINNED[resolved(profile).skin ?? ""]; return skinned ? article(`${skinned} woman`) : ""; };

/** How earlier releases said some of these, and their weights. Texts that were written then can still be changed by choice. */
const SKINNED_BEFORE: Record<string, string> = { beige: "a medium-skinned woman", olive: "a light olive-skinned woman" };
const SKIN_BEFORE: Record<string, string> = { olive: "light olive skin" };
export const skinnedBefore = (profile: Profile) => SKINNED_BEFORE[resolved(profile).skin ?? ""] ?? "";
export const skinBefore = (profile: Profile) => SKIN_BEFORE[resolved(profile).skin ?? ""] ?? "";
const EYES_BEFORE: Record<string, string> = { amber: "golden amber eyes, light honey-colored irises", hazel: "hazel eyes, greenish-brown irises" };
export const eyesBefore = (profile: Profile) => EYES_BEFORE[resolved(profile).eyes ?? ""] ?? "";
const ORIGIN_BEFORE: Record<string, number> = { porcelain: 0.5, fair: 0.5, "dark-brown": 0.5, deep: 0.4 };

/** How much her skin counts where she is named, and how much where she is from. */
export const whoStrength = (profile: Profile): [her: number, origin: number] => [HER[resolved(profile).skin ?? ""] ?? 1.25, ORIGIN];
/** All weights that came from here and not from the user: now, on 2027-01-02 and on 2027-01-01. */
export const ownStrengths = (profile: Profile): [her: number, origin: number][] => { const now = whoStrength(profile); return [now, [now[0], ORIGIN_BEFORE[resolved(profile).skin ?? ""] ?? 0.6], [1.25, 0.8]]; };

/** Who she is, for an invented character: her skin, and then who that is. Models without weights understand whole sentences, and get one. */
export function whoWords(profile: Profile, weighted: boolean, [her, origin] = whoStrength(profile)): [her: string, who: string] {
  const skinned = skinnedWords(profile);
  if (!weighted || !skinned) return [weighted ? stress(whoIs(profile), WHO) : whoIs(profile), ""];
  return [stress(skinned, her), stress(whoIs(profile), origin)];
}
/** The same with all about her skin in between. */
export const herWords = (profile: Profile, weighted: boolean, tint: string, strength?: [her: number, origin: number]) => { const [her, who] = whoWords(profile, weighted, strength); return [her, tint, who].filter(Boolean).join(", "); };

/** Her skin once more, for the end of a text. */
export function skinAgain(profile: Profile, weighted: boolean, close: boolean): string {
  const skinned = weighted ? SKINNED[resolved(profile).skin ?? ""] : "";
  return skinned ? stress(`${skinned.replace("-skinned", " skin")} on her face${close ? " and neck" : ", neck, arms and hands"}`, 1.2) : "";
}

/** Like `profileParts`, with weights on what models tend to miss. What says nothing, such as "natural lips", is left out. */
export function characterParts(profile: Profile, { expression, close, weighted }: { expression: string; close: boolean; weighted: boolean }) {
  const clean = consistent(profile, { expression });
  const found = resolved(clean);
  const plain = profileParts(clean);
  const say = (trait: Trait, text: string, weight = 1) => (weighted && found[trait] ? stress(text, weight) : text);
  const hidden = clean.accessories.includes("sunglasses");
  return {
    ...plain,
    age: weighted ? stress(ageWords(clean.age).look, AGE_WEIGHT(clean.age)) : ageWords(clean.age).look,
    // Nobody's height shows in a picture of a face.
    height: close ? "" : plain.height,
    body: say("body", plain.body, close ? 1 : BODY[found.body ?? ""]?.[0]),
    skin: say("skin", (weighted && SKIN[found.skin ?? ""]?.[2]) || plain.skin, SKIN[found.skin ?? ""]?.[0]),
    eyes: hidden ? "" : say("eyes", (weighted && eyesOf(found)?.[2]) || plain.eyes, eyesOf(found)?.[0]),
    // Without help, short hair grows with every step away from the camera.
    hair: say("hair", found.length === "bob" ? plain.hair.replace("chin-length", "short chin-length bob-cut") : plain.hair, Math.max(SHORT.has(found.length ?? "") ? 1.3 : 1, DARK.has(found.skin ?? "") && BRIGHT.has(found.hair ?? "") ? 1.45 : 1, HAIR[found.hair ?? ""]?.[0] ?? 1)),
    face: say("face", plain.face, 1.1),
    // For the pass that paints her face once more. In the whole picture the plain words are enough.
    ...(weighted && clean.details.freckles === "many" && { freckles: stress(plain.freckles, 1.3) }),
    brows: found.brows === "natural" ? "" : plain.brows,
    lips: found.lips === "natural" ? "" : plain.lips,
  };
}

/** What to avoid because it would be somebody else. */
export function characterNegative(profile: Profile, { expression, close, weighted = true }: { expression: string; close: boolean; weighted?: boolean }): string {
  const clean = consistent(profile, { expression });
  const found = resolved(clean);
  const chosen = (trait: Trait) => found[trait] ?? "";
  const words = [
    SKIN[chosen("skin")]?.[1], // first, where it counts most
    ageWords(clean.age).avoid,
    clean.accessories.includes("sunglasses") ? "" : eyesOf(found)?.[1],
    HAIR[chosen("hair")]?.[1], LENGTH[chosen("length")], STYLE[chosen("hairstyle")],
    close ? "" : BODY[chosen("body")]?.[1],
    chosen("makeup") === "none" ? "makeup, lipstick" : "",
  ].flatMap((text) => (text ? text.split(", ") : []));
  return [...new Set(weighted ? words : words.map((each) => each.replace(/^\((.*):[\d.]+\)$/, "$1")))].join(", ");
}

/** What stays the same in every picture of her. Clothes, places and moods come and go. */
export const faceOf = (profile: Profile | null) => {
  if (!profile) return "";
  const found = resolved(profile);
  const own: Record<string, string> = profileParts(profile);
  const fine = DETAIL_NAMES.filter((each) => !BODY_DETAILS.includes(each)).flatMap((each) => own[each] || []);
  // Whoever has no finer points is known by the same text as before there were any.
  return JSON.stringify([profile.age, profile.context ? profile.nationalities : [], ...TRAIT_NAMES.filter((trait) => !["body", "makeup"].includes(trait)).map((trait) => found[trait]), ...(fine.length > 0 ? [fine] : [])]);
};

/** Her face alone, for the pass that paints it once more at full detail. In a picture of all of her, a face has too few points for the right eyes. */
export function faceWords(profile: Profile, { expression, mood, light, weighted }: { expression: string; mood: string; light: string; weighted: boolean }): string {
  const own = characterParts(profile, { expression, close: true, weighted });
  const fine = (which: readonly (keyof typeof own)[]) => which.map((each) => own[each]);
  return `${[`A photorealistic close-up portrait of ${herWords(profile, weighted, own.skin)}`, own.hair, own.eyes, own.age, ...fine(HAIR_DETAILS), ...fine(SKIN_DETAILS), own.face, own.brows, own.lips, ...fine(FACE_DETAILS), mood, own.makeup, own.accessories && `wearing ${own.accessories}`, light, "realistic skin texture, natural colors, sharp focus on the eyes", skinAgain(profile, weighted, true)].filter(Boolean).join(", ")}.`;
}
