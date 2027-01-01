import { flagOf, nationalityOf, placeName } from "./countries";
import { BODY_DETAILS, detailTexts, FACE_DETAILS, HAIR_DETAILS, NO_DETAILS, pickDetail, readDetails, SKIN_DETAILS, type Detail, type Details, type Rest } from "./details";
import { familyFirst, namesFor } from "./people";

/** Who a character is, in words that the user chose. Shared by the page and the server. Nothing here is ever read from a photograph. */

interface Option {
  label: string;
  /** What it adds to the prompt. */
  text: string;
  /** A color to show beside its name. */
  dot?: string;
}
const options = <K extends string>(all: Record<K, [label: string, text: string, dot?: string]>) =>
  Object.fromEntries((Object.entries(all) as [K, [string, string, string?]][]).map(([key, [label, text, dot]]) => [key, { label, text, ...(dot && { dot }) }])) as Record<K, Option>;

export const TRAITS = {
  skin: options({
    porcelain: ["Porcelain", "very fair porcelain skin", "#f7e3d8"], fair: ["Fair", "fair skin", "#f1d3bf"], light: ["Light", "light skin", "#e8c1a4"], beige: ["Beige", "medium beige skin", "#d9a982"],
    olive: ["Olive", "olive skin", "#c39a6b"], tan: ["Tan", "tanned skin", "#b27f52"], brown: ["Brown", "brown skin", "#8d5a37"], "dark-brown": ["Dark brown", "dark brown skin", "#643b24"], deep: ["Deep", "deep ebony skin", "#402618"],
  }),
  eyes: options({
    brown: ["Brown", "brown eyes", "#6b4226"], "dark-brown": ["Dark brown", "very dark brown eyes", "#3a2417"], hazel: ["Hazel", "hazel eyes", "#8e7a3c"], amber: ["Amber", "golden amber eyes", "#b8782a"],
    green: ["Green", "green eyes", "#5f8a4e"], blue: ["Blue", "blue eyes", "#4a7fb5"], gray: ["Gray", "light silver-gray eyes", "#8b959c"],
  }),
  hair: options({
    black: ["Black", "black", "#17141a"], "dark-brown": ["Dark brown", "dark brown", "#3a251b"], brown: ["Brown", "chestnut brown", "#6a4229"], "light-brown": ["Light brown", "light brown", "#98704a"],
    "dark-blonde": ["Dark blonde", "dark blonde", "#b48f58"], blonde: ["Blonde", "golden blonde", "#dcb868"], platinum: ["Platinum", "platinum blonde", "#efe3c4"], auburn: ["Auburn", "auburn", "#7c331f"],
    red: ["Red", "copper red", "#b84e24"], gray: ["Gray", "gray", "#9a9a9c"], white: ["White", "white", "#ecebe8"],
  }),
  length: options({
    pixie: ["Very short", "very short pixie-cut"], short: ["Short", "short ear-length"], bob: ["Chin length", "chin-length"], shoulder: ["Shoulder length", "shoulder-length"], long: ["Long", "long"], "very-long": ["Very long", "very long waist-length"],
  }),
  // A text that begins with "in" or "with" comes after the word "hair".
  hairstyle: options({
    straight: ["Straight", "straight"], wavy: ["Wavy", "wavy"], curly: ["Curly", "curly"], coily: ["Coily", "natural afro-textured coily"], bangs: ["With bangs", "with bangs across the forehead"], ponytail: ["Ponytail", "in a high ponytail"],
    bun: ["Bun", "in an elegant bun"], braid: ["Braid", "in a side braid over the shoulder"], "half-up": ["Half up", "in a half-up half-down hairstyle, the rest falling loose"], slicked: ["Slicked back", "in a sleek slicked-back hairstyle"],
  }),
  face: options({ oval: ["Oval", "oval face"], round: ["Round", "very round face with full soft cheeks"], square: ["Square", "square face with a wide strong angular jaw"], heart: ["Heart", "heart-shaped face with a wide forehead and a narrow pointed chin"], diamond: ["Diamond", "diamond-shaped face with prominent wide cheekbones"], long: ["Long", "very long narrow face with a tall forehead"] }),
  brows: options({ natural: ["Natural", "natural eyebrows"], thin: ["Thin", "very thin plucked eyebrows"], thick: ["Thick", "very thick bushy eyebrows"], arched: ["Arched", "high arched eyebrows"], straight: ["Straight", "flat straight eyebrows without an arch"], soft: ["Soft", "sparse soft light eyebrows"] }),
  lips: options({ natural: ["Natural", "natural lips"], thin: ["Thin", "very thin narrow lips"], full: ["Full", "very full plump lips"], wide: ["Wide", "wide mouth with broad lips"], bow: ["Cupid’s bow", "lips with a pronounced cupid's bow"], small: ["Small", "small mouth with petite lips"] }),
  body: options({ slim: ["Slim", "slim slender build"], athletic: ["Athletic", "athletic toned build"], average: ["Average", "average build with a soft waist"], curvy: ["Curvy", "curvy hourglass figure with wide hips"], "plus-size": ["Plus size", "plus-size build"], muscular: ["Muscular", "muscular build"] }),
  makeup: options({ none: ["No makeup", "bare face without makeup"], natural: ["Natural", "natural light makeup"], glam: ["Soft glam", "soft glam makeup with a warm glow"], smoky: ["Smoky eyes", "smoky eye makeup"], "red-lips": ["Red lips", "classic makeup with red lipstick"], bold: ["Colorful", "bold colorful eye shadow"] }),
} as const satisfies Record<string, Record<string, Option>>;
export type Trait = keyof typeof TRAITS;
export const TRAIT_NAMES = Object.keys(TRAITS) as Trait[];
export const TRAIT_LABEL: Record<Trait, string> = { skin: "Skin color", eyes: "Eye color", hair: "Hair color", length: "Hair length", hairstyle: "Hairstyle", face: "Face shape", brows: "Eyebrows", lips: "Lips", body: "Body type", makeup: "Makeup" };

export const ACCESSORIES = options({
  hoops: ["Hoop earrings", "gold hoop earrings"], pearls: ["Pearl earrings", "pearl earrings"], necklace: ["Necklace", "delicate gold necklace"], glasses: ["Glasses", "stylish eyeglasses"],
  sunglasses: ["Sunglasses", "sunglasses"], hat: ["Hat", "wide-brimmed hat"], scarf: ["Scarf", "silk scarf around the neck"], flower: ["Flower in her hair", "flower in the hair"],
});
export type Accessory = keyof typeof ACCESSORIES;
export const MOST_ACCESSORIES = 3;

export const PERSONALITY = options({
  confident: ["Confident", "confident"], warm: ["Warm", "warm"], cheerful: ["Cheerful", "cheerful"], calm: ["Calm", "calm"], elegant: ["Elegant", "elegant"], adventurous: ["Adventurous", "adventurous"], creative: ["Creative", "creative"],
  playful: ["Playful", "playful"], serious: ["Serious", "serious"], mysterious: ["Mysterious", "mysterious"], shy: ["Shy", "shy"], ambitious: ["Ambitious", "determined"],
});
export type Personality = keyof typeof PERSONALITY;
export const MOST_PERSONALITY = 3;
export const OCCUPATIONS = ["Architect", "Artist", "Chef", "Dancer", "Doctor", "Engineer", "Entrepreneur", "Fashion designer", "Florist", "Journalist", "Lawyer", "Musician", "Nurse", "Photographer", "Pilot", "Scientist", "Teacher", "Tour guide", "Winemaker", "Writer", "Yoga teacher", "Retired"];

export const AGE = [18, 90] as const;
export const HEIGHT = [140, 210] as const;
/** What can be typed. The slider covers what is usual. */
export const HEIGHT_TYPED = [100, 240] as const;

export interface Profile {
  /** Country codes, or the user's own words. The first one leads. */
  nationalities: string[];
  /** A country code, or the user's own words. */
  country: string | null;
  region: string;
  city: string;
  /** What she grew up speaking. It is written down, and never said to a model. */
  language: string;
  /** The part of her name that is her first name. Null where nobody said, and then it is read from the name. */
  given: string | null;
  age: number | null;
  /** In centimeters. An approximate instruction: no model measures anybody. */
  height: number | null;
  occupation: string;
  personality: Personality[];
  traits: Record<Trait, string>;
  /** The finer points. Unlike a trait, "auto" here means that nothing is said about it. */
  details: Details;
  accessories: Accessory[];
  /** Whether nationality and origin are mentioned in the prompt. */
  context: boolean;
  /**
   * Decides what "Automatic" stands for, so that she looks the same tomorrow. It has nothing to do with where she is from.
   * Null for a woman with a LoRA: that shows how she looks, and only what the user chose is added.
   */
  roll: number | null;
}
const AUTO_TRAITS = Object.fromEntries(TRAIT_NAMES.map((trait) => [trait, "auto"])) as Record<Trait, string>;
export const NEW_PROFILE: Profile = { nationalities: [], country: null, region: "", city: "", language: "", given: null, age: null, height: null, occupation: "", personality: [], traits: AUTO_TRAITS, details: NO_DETAILS, accessories: [], context: true, roll: null };

export const optionOf = (trait: Trait, key: string): Option | undefined => (Object.hasOwn(TRAITS[trait], key) ? (TRAITS[trait] as Record<string, Option>)[key] : undefined);

/** The user's own words, without anything that means something to the engine. */
const words = (value: unknown, most = 60) => (typeof value === "string" ? value.replace(/[<>()[\]{}|\\]/g, "").replace(/\s+/g, " ").trim().slice(0, most) : "");
const several = <K extends string>(value: unknown, all: Record<K, unknown>, most: number): K[] => (Array.isArray(value) ? ([...new Set(value)].filter((each) => typeof each === "string" && Object.hasOwn(all, each)) as K[]).slice(0, most) : []);

export function readProfile(value: unknown): Profile {
  const raw = (typeof value === "object" && value !== null ? value : {}) as Partial<Record<keyof Profile, unknown>>;
  const whole = (each: unknown, [low, high]: readonly [number, number]) => (typeof each === "number" && Number.isInteger(each) && each >= low && each <= high ? each : null);
  const traits = (typeof raw.traits === "object" && raw.traits !== null ? raw.traits : {}) as Record<string, unknown>;
  return {
    nationalities: Array.isArray(raw.nationalities) ? [...new Set(raw.nationalities.map((each) => words(each)).filter(Boolean))].slice(0, 4) : [],
    country: words(raw.country) || null,
    region: words(raw.region),
    city: words(raw.city),
    language: words(raw.language),
    given: typeof raw.given === "string" ? words(raw.given) : null,
    age: whole(raw.age, AGE),
    height: whole(raw.height, HEIGHT_TYPED),
    occupation: words(raw.occupation),
    personality: several(raw.personality, PERSONALITY, MOST_PERSONALITY),
    traits: Object.fromEntries(TRAIT_NAMES.map((trait) => [trait, typeof traits[trait] === "string" && optionOf(trait, traits[trait]) ? traits[trait] : "auto"])) as Record<Trait, string>,
    details: readDetails(raw.details),
    accessories: several(raw.accessories, ACCESSORIES, MOST_ACCESSORIES),
    context: raw.context !== false,
    roll: whole(raw.roll, [0, 0xffffffff]),
  };
}

/** Why it can't be kept as it is. An age that isn't an adult's is refused, never corrected quietly. */
export function profileProblem(value: unknown): string | null {
  const { age, height } = (typeof value === "object" && value !== null ? value : {}) as { age?: unknown; height?: unknown };
  const outside = (each: unknown, [low, high]: readonly [number, number]) => each !== null && each !== undefined && !(typeof each === "number" && Number.isInteger(each) && each >= low && each <= high);
  if (outside(age, AGE)) return `Everyone here is an adult: choose an age from ${AGE[0]} to ${AGE[1]}.`;
  return outside(height, HEIGHT_TYPED) ? `Choose a height from ${HEIGHT_TYPED[0]} to ${HEIGHT_TYPED[1]} cm.` : null;
}

// ---------- Automatic ----------

type Random = () => number;
const LOOSE = ["straight", "wavy", "curly", "coily"];
/** How often each option comes up by itself. An option that isn't named doesn't. */
const OFTEN: Partial<Record<Trait, Record<string, number>>> = {
  eyes: { brown: 4, "dark-brown": 3, hazel: 2, amber: 1, green: 2, blue: 3, gray: 1 },
  hair: { black: 4, "dark-brown": 4, brown: 4, "light-brown": 3, "dark-blonde": 2, blonde: 3, platinum: 1, auburn: 2, red: 2 },
  length: { short: 1, bob: 2, shoulder: 4, long: 5, "very-long": 1, pixie: 1 },
  hairstyle: { straight: 4, wavy: 5, curly: 3, coily: 1, bangs: 1, ponytail: 1, bun: 1, braid: 1, "half-up": 1 },
  body: { slim: 3, athletic: 3, average: 4, curvy: 3, "plus-size": 1 },
  makeup: { natural: 5, none: 1, glam: 2, "red-lips": 1 },
};
function pick(trait: Trait, random: Random, { age, length }: { age: number | null; length: string }): string {
  let often = OFTEN[trait] ?? Object.fromEntries(Object.keys(TRAITS[trait]).map((key) => [key, 1]));
  if (trait === "hair" && age !== null && age >= 55) often = { ...often, gray: age >= 65 ? 24 : 8, white: age >= 70 ? 18 : 2 };
  if (trait === "hairstyle" && (length === "pixie" || length === "short")) often = Object.fromEntries(Object.entries(often).filter(([key]) => LOOSE.includes(key)));
  const all = Object.entries(often);
  let left = random() * all.reduce((sum, [, weight]) => sum + weight, 0);
  return (all.find(([, weight]) => (left -= weight) < 0) ?? all[all.length - 1])[0];
}
/** The same number for the same words, from 0 to 1. */
export function chance(text: string): number {
  let hash = 0x811c9dc5;
  for (const letter of text) hash = Math.imul(hash ^ letter.codePointAt(0)!, 0x01000193);
  hash = Math.imul(hash ^ (hash >>> 15), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return ((hash ^ (hash >>> 16)) >>> 0) / 2 ** 32;
}

/** What each trait stands for. Null where nothing is said about it. */
export function resolved({ traits, age, roll }: Profile): Record<Trait, string | null> {
  const found = {} as Record<Trait, string | null>;
  for (const trait of TRAIT_NAMES) found[trait] = traits[trait] !== "auto" ? traits[trait] : roll === null ? null : pick(trait, () => chance(`${roll}/${trait}`), { age, length: found.length ?? "" });
  return found;
}
export const newRoll = (random: Random = Math.random) => Math.floor(random() * 2 ** 32);

/** What the finer points have to agree with. */
export const restOf = (profile: Profile): Rest => {
  const { hair, length, hairstyle, body } = resolved(profile);
  return { age: profile.age, height: profile.height, hair, length, hairstyle, body };
};
/** Hair that ends at the ears can't be tied. */
export const TIED: readonly string[] = ["ponytail", "bun", "braid", "half-up"];
export const CROPPED: readonly string[] = ["pixie", "short"];

// ---------- Her name ----------

/** A full name in its two parts. Whoever wrote one of them down is believed; otherwise the names of her country decide. */
export function nameParts(name: string, { given, nationalities }: Pick<Profile, "given" | "nationalities">): { first: string; last: string } {
  const code = nationalities[0];
  const turned = familyFirst(code);
  if (given !== null) {
    if (given === "") return { first: "", last: name };
    if (name === given) return { first: given, last: "" };
    // Her nationality may have changed after the name was written.
    for (const end of [turned, !turned]) if (end ? name.endsWith(` ${given}`) : name.startsWith(`${given} `)) return { first: given, last: end ? name.slice(0, -given.length - 1) : name.slice(given.length + 1) };
  }
  const whole = name.trim();
  const { first, family } = namesFor(code);
  const known = turned ? first.find((each) => whole.endsWith(` ${each}`)) : first.filter((each) => whole.startsWith(`${each} `)).sort((a, b) => b.length - a.length)[0];
  if (known) return { first: known, last: turned ? whole.slice(0, -known.length - 1) : whole.slice(known.length + 1) };
  const last = turned ? family.find((each) => whole.startsWith(`${each} `)) : family.find((each) => whole.endsWith(` ${each}`));
  if (last) return { first: turned ? whole.slice(last.length + 1) : whole.slice(0, -last.length - 1), last };
  const at = whole.indexOf(" ");
  if (at < 0) return { first: whole, last: "" };
  const [a, b] = [whole.slice(0, at), whole.slice(at + 1)];
  return turned ? { first: b, last: a } : { first: a, last: b };
}
/** The full name in the order that is usual where she is from. */
export const joinName = (first: string, last: string, { nationalities }: Pick<Profile, "nationalities">) => (familyFirst(nationalities[0]) ? [last, first] : [first, last]).filter(Boolean).join(" ");

/** Writes down what is automatic now, so that every trait can be seen and changed. */
export function settle(profile: Profile, keep: (trait: Trait) => boolean = () => false): Profile {
  const found = resolved(profile);
  return { ...profile, traits: Object.fromEntries(TRAIT_NAMES.map((trait) => [trait, keep(trait) ? profile.traits[trait] : (found[trait] ?? "auto")])) as Record<Trait, string> };
}

/** Other finer points, which go with the rest of her. */
export function randomDetails(profile: Profile, which: readonly Detail[], random: Random = Math.random): Profile {
  const rest = restOf(profile);
  return { ...profile, details: { ...profile.details, ...Object.fromEntries(which.map((each) => [each, pickDetail(each, rest, random)])) } };
}

/** Other looks, except for what is locked. Who she is stays. */
export function randomAppearance(profile: Profile, locked: ReadonlySet<string>, random: Random = Math.random): Profile {
  const traits = { ...profile.traits };
  for (const trait of TRAIT_NAMES) if (!locked.has(trait)) traits[trait] = pick(trait, random, { age: profile.age, length: traits.length });
  // A style that stays decides how short her hair can be.
  for (let tries = 0; tries < 40 && !locked.has("length") && locked.has("hairstyle") && TIED.includes(traits.hairstyle) && CROPPED.includes(traits.length); tries++) traits.length = pick("length", random, { age: profile.age, length: "" });
  const extras = (Object.keys(ACCESSORIES) as Accessory[]).filter((each) => each !== "sunglasses"); // they hide her eyes, so only the user puts them on
  return { ...profile, traits, roll: newRoll(random), accessories: locked.has("accessories") ? profile.accessories : random() < 0.5 ? [] : [extras[Math.floor(random() * extras.length)]] };
}

// ---------- The prompt ----------

const joined = (all: string[]) => (all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}` : (all[0] ?? ""));
export const article = (text: string) => `${/^(?:[aeiou]|8|18\b|11\b)/i.test(text) ? "an" : "a"} ${text}`;

/** "Seville, Andalusia, Spain" */
export const originOf = ({ city, region, country }: Pick<Profile, "city" | "region" | "country">) => [city, region === city ? "" : region, country ? placeName(country) : ""].filter(Boolean).join(", ");

/** "a 32-year-old Spanish woman from Seville, Andalusia, Spain" */
export function whoIs(profile: Profile | null): string {
  if (!profile) return "an adult woman";
  const { age, nationalities, context } = profile;
  const from = context ? originOf(profile) : "";
  return article([age === null ? "adult" : `${age}-year-old`, age !== null && age <= 25 ? "adult" : "", context ? joined(nationalities.map(nationalityOf)) : "", "woman", from && `from ${from}`].filter(Boolean).join(" "));
}

export const stature = (height: number) => (height < 155 ? "petite stature" : height < 163 ? "short stature" : height < 172 ? "medium height" : height < 180 ? "tall" : "very tall");

/** "long dark brown wavy hair in a ponytail". Empty when nothing is known about it. */
function hairText({ hair, length, hairstyle }: Record<Trait, string | null>): string {
  const say = (trait: Trait, key: string | null) => (key && optionOf(trait, key)?.text) || "";
  const style = say("hairstyle", hairstyle);
  const after = /^(?:in|with) /.test(style);
  return hair || length || hairstyle ? [say("length", length), after ? "" : style, say("hair", hair), "hair", after ? style : ""].filter(Boolean).join(" ") : "";
}

const NOBODY: Rest = { age: null, height: null, hair: null, length: null, hairstyle: null, body: null };
/** What the profile adds to a prompt, under fixed names. */
export function profileParts(profile: Profile | null) {
  const found = profile && resolved(profile);
  const say = (trait: Trait) => (found?.[trait] && optionOf(trait, found[trait])?.text) || "";
  const fine = detailTexts(profile?.details ?? NO_DETAILS, profile ? restOf(profile) : NOBODY);
  const some = (which: readonly Detail[]) => Object.fromEntries(which.map((each) => [each, fine[each]])) as Record<Detail, string>;
  return {
    height: profile?.height ? `${stature(profile.height)}, about ${profile.height} cm tall` : "",
    body: say("body"), skin: say("skin"), eyes: say("eyes"), face: say("face"), brows: say("brows"), lips: say("lips"),
    hair: found ? hairText(found) : "",
    ...some([...SKIN_DETAILS, ...FACE_DETAILS, ...HAIR_DETAILS, ...BODY_DETAILS]),
    makeup: say("makeup"),
    accessories: profile ? joined(profile.accessories.map((each) => ACCESSORIES[each].text)) : "",
    manner: profile?.personality.length ? `${joined(profile.personality.map((each) => PERSONALITY[each].text))} demeanor` : "",
    work: profile?.occupation ? (/^retired$/i.test(profile.occupation) ? "retired" : `working as ${article(profile.occupation.toLowerCase())}`) : "",
  };
}
/** Everything that describes her, for in front of a text that was written about somebody else. */
export const identityOf = (profile: Profile | null): string[] => (profile ? [whoIs(profile), ...Object.values(profileParts(profile)).filter(Boolean)] : []);

/** A few words under her name. */
export const aboutProfile = (profile: Profile): string | null => [profile.age, profile.city || (profile.country && placeName(profile.country)) || (profile.nationalities[0] && nationalityOf(profile.nationalities[0]))].filter(Boolean).join(", ") || null;
/** The lines on her card: who she is, and where she is from. What her own page says fills in while the user hasn't written it down. */
export function linesOf({ profile, about }: { profile: Profile | null; about: string | null }): string[] {
  const lines = profile ? [
    [...(profile.nationalities.length > 0 ? [joined(profile.nationalities.map(nationalityOf))] : []), profile.age, profile.height && `${profile.height} cm`].filter(Boolean).join(" · "),
    [profile.city, profile.country && placeName(profile.country)].filter(Boolean).join(", "),
  ].filter(Boolean) : [];
  return profile && (profile.age || profile.country || profile.city || profile.nationalities.length > 0) ? lines : [...lines, ...(about ? [about] : [])];
}
export const flagsOf = ({ nationalities, country }: Pick<Profile, "nationalities" | "country">) => (nationalities.length > 0 ? nationalities : country ? [country] : []).map(flagOf).join("");
