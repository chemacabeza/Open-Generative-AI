import { COUNTRIES, countryOf } from "./countries";
import { fullName } from "./people";
import { AGE, HEIGHT, NEW_PROFILE, newRoll, OCCUPATIONS, PERSONALITY, randomAppearance, readProfile, resolved, settle, TRAIT_NAMES, type Personality, type Profile, type Trait } from "./profile";
import { AUTO_LOOK, change, CHOICES, EXPRESSION, isCreated, NEW_PREFS, portrait, readPrefs, surprise, type Choice, type Extra, type Look, type Woman, type WomanPrefs } from "./women";

/** A character while she is being made. Her number is hers from the start, so that every picture of her stays with her. */
export interface Draft {
  id: string;
  name: string;
  profile: Profile;
  prefs: WomanPrefs;
  /** What the random buttons leave alone. */
  locks: string[];
  /** What the user filled in by hand. It stays too, unless its own button is pressed. */
  edited: string[];
}
type Random = () => number;

export const PLACE: readonly string[] = ["country", "region", "city"];
export const FORM_LOOKS: readonly string[] = ["hair", "length", "eyes", "skin", "body", "hairstyle", "expression"];
/** Everything about how she looks, also what the short form doesn't ask. */
const LOOKS: readonly string[] = [...TRAIT_NAMES, "accessories", "expression"];
/** What a nationality fills in. */
const REST: readonly string[] = ["name", ...PLACE, "age", "height", ...LOOKS, "photograph"];

const START = { age: 30, height: 168 };
export const newDraft = (uuid: string, roll = newRoll()): Draft => ({ id: `created-${uuid}`, name: "", profile: { ...NEW_PROFILE, ...START, roll }, prefs: NEW_PREFS, locks: [], edited: [] });

/** The place was one lock once. */
const marks = (value: unknown): string[] => (Array.isArray(value) ? [...new Set(value.filter((each) => typeof each === "string").flatMap((each: string) => (each === "origin" ? PLACE : [each])))] : []);

/** From what the browser kept. Null when that isn't a draft. */
export function readDraft(text: string | null): Draft | null {
  try {
    const raw = JSON.parse(text ?? "null") as Partial<Record<keyof Draft, unknown>> | null;
    if (!raw || typeof raw.id !== "string" || !isCreated(raw.id)) return null;
    const profile = readProfile(raw.profile);
    return { id: raw.id, name: typeof raw.name === "string" ? raw.name.slice(0, 60) : "", profile: { ...profile, roll: profile.roll ?? newRoll() }, prefs: readPrefs(raw.prefs), locks: marks(raw.locks), edited: marks(raw.edited) };
  } catch {
    return null;
  }
}

/** Somebody who is in the studio already. With a LoRA, "Automatic" means: as it shows her. */
export const draftOf = ({ id, name, profile }: Pick<Woman, "id" | "name" | "profile">, prefs: WomanPrefs): Draft => ({ id, name, profile: profile ?? NEW_PROFILE, prefs, locks: [], edited: [] });

/** One change, taken into the prompt too when the user wrote it. */
export function edit(draft: Draft, next: { name?: string; profile?: Partial<Profile>; prefs?: Partial<WomanPrefs> }, words: readonly string[] = [], extras: readonly Extra[] = []): Draft {
  const profile = { ...draft.profile, ...next.profile };
  const { look, improved, scene, extras: added, ...rest } = next.prefs ?? {};
  const picture = { ...(look && { look }), ...(improved !== undefined && { improved }), ...(scene !== undefined && { scene }), ...(added !== undefined && { extras: added }) };
  return { ...draft, name: next.name ?? draft.name, profile, prefs: { ...change(draft.prefs, words, picture, { profile: draft.profile, next: profile, extras, invented: isCreated(draft.id) }), ...rest } };
}

const one = <T,>(all: readonly T[], random: Random): T => all[Math.floor(random() * all.length)];

interface Around {
  random?: Random;
  words?: readonly string[];
  extras?: readonly Extra[];
  /** Names of women who are here already. */
  taken?: readonly string[];
}

/**
 * What a button leaves as it is: everything locked, and what was filled in by hand. A button for just one thing, such as
 * her age, was pressed to replace that: when everything it could change was filled in by hand, only the locks count.
 */
export function kept({ locks, edited }: Pick<Draft, "locks" | "edited">, fields: readonly string[], just: boolean): Set<string> {
  const all = new Set([...locks, ...edited]);
  return just && fields.every((each) => all.has(each)) ? new Set(locks) : all;
}
export const canRenew = (draft: Draft, fields: readonly string[]) => fields.some((each) => !kept(draft, fields, true).has(each));

/** A real place in her country that agrees with whatever stays. Null when nothing that is known does. */
function somewhere({ nationalities, country, region, city }: Profile, stays: ReadonlySet<string>, random: Random): Pick<Profile, "country" | "region" | "city"> | null {
  const rows = (code: string | null | undefined) => { const home = countryOf(code ?? ""); return home ? home.cities.map((each) => ({ country: home.code, ...each })) : []; };
  const fits = (all: ReturnType<typeof rows>) => all.filter((each) => (!stays.has("region") || !region || each.region === region) && (!stays.has("city") || !city || each.city === city));
  // A town that stays is the one it was: there is a Córdoba in Spain and another one in Argentina.
  const here = stays.has("country") || (stays.has("city") && city) || (stays.has("region") && region) ? fits(rows(country)) : [];
  let found = here.length > 0 ? here : fits(rows(stays.has("country") ? country : nationalities[0]));
  if (found.length === 0 && !stays.has("country")) found = fits((stays.has("region") && region) || (stays.has("city") && city) ? COUNTRIES.flatMap(({ code }) => rows(code)) : []);
  const others = found.filter((each) => each.city !== city || each.country !== country);
  const place = found.length > 0 ? one(others.length > 0 ? others : found, random) : null;
  return place && { country: place.country, region: stays.has("region") ? region : place.region, city: stays.has("city") ? city : place.city };
}

/** New values for these fields, except for what stays. Together they are always one possible person. */
export function renew(draft: Draft, fields: readonly string[], { random = Math.random, words = [], extras = [], taken = [] }: Around = {}, just = true): Draft {
  const stays = kept(draft, fields, just);
  const wants = (field: string) => fields.includes(field) && !stays.has(field);
  const before = draft.profile;
  let profile: Profile = { ...before };
  if (wants("nationality")) profile.nationalities = [one(COUNTRIES, random).code];
  if (PLACE.some(wants)) {
    const all = new Set(PLACE.filter((each) => !wants(each)));
    profile = { ...profile, ...somewhere(profile, all, random) };
  }
  // Adults of every age, the younger half a little more often.
  const another = (now: number | null, make: () => number) => { let next = make(); for (let tries = 0; tries < 8 && next === now; tries++) next = make(); return next; };
  if (wants("age")) profile.age = another(before.age, () => AGE[0] + Math.floor(random() ** 1.5 * (AGE[1] - AGE[0] + 1)));
  if (wants("height")) profile.height = another(before.height, () => Math.min(HEIGHT[1], Math.max(HEIGHT[0], Math.round(144 + ((random() + random() + random()) / 3) * 46))));
  if (LOOKS.some((each) => each !== "expression" && wants(each))) profile = randomAppearance(profile, new Set(LOOKS.filter((each) => !wants(each))), random);
  let look = draft.prefs.look;
  if (wants("photograph")) {
    const next = portrait(random);
    look = { ...look, ...Object.fromEntries(Object.entries(next).filter(([key]) => !stays.has(key))) };
  }
  if (wants("expression")) look = { ...look, expression: one(Object.keys(EXPRESSION), random) };
  const name = wants("name") ? fullName(profile.nationalities[0], random, [...taken, draft.name]) : draft.name;
  return edit(draft, { name, profile, ...(look !== draft.prefs.look && { prefs: { look } }) }, words, extras);
}

/** Everything about her from her nationality alone. */
export const fromNationality = (draft: Draft, around?: Around) => renew(draft, REST, around, false);
/** Her name and place again, and whatever is still open. The rest stays. */
export function fillFrom(draft: Draft, around?: Around): Draft {
  const { profile, prefs } = draft;
  const open = [...(profile.age === null ? ["age"] : []), ...(profile.height === null ? ["height"] : []), ...TRAIT_NAMES.filter((trait) => profile.traits[trait] === "auto"), ...(prefs.look.expression === "auto" ? ["expression"] : [])];
  return renew(draft, ["name", ...PLACE, ...open], around, false);
}
export const everything = (draft: Draft, around?: Around) => renew(draft, ["nationality", ...REST], around, false);

/** Where somebody new is from until another nationality is chosen. */
const HOME = "ES";
/**
 * For the form, in which nothing is ever left open. Whoever has a nationality at most is made up entirely. Otherwise only what
 * is missing gets a value, and what was automatic is written down as what it stood for already.
 */
export function ready(draft: Draft, around: Around = {}): Draft {
  const { words, extras } = around;
  const { name, profile, prefs, locks, edited } = draft;
  const { country, region, city, traits } = profile;
  const known = profile.nationalities.length > 0 ? draft : edit(draft, { profile: { nationalities: [countryOf(country ?? "")?.code ?? HOME] } }, words, extras);
  const looks = FORM_LOOKS.filter((each) => (each === "expression" ? prefs.look.expression : traits[each as Trait]) === "auto");
  const bare = !name.trim() && !country && !region && !city && looks.length === FORM_LOOKS.length && edited.length === 0 && locks.length === 0;
  // An age or a height that isn't the one everybody begins with was chosen.
  if (bare) return renew(known, REST.filter((each) => !(each === "age" && profile.age !== null && profile.age !== START.age) && !(each === "height" && profile.height !== null && profile.height !== START.height)), around, false);
  const open = [...(name.trim() ? [] : ["name"]), ...(country ? [] : ["country"]), ...(region ? [] : ["region"]), ...(city ? [] : ["city"]), ...(profile.age === null ? ["age"] : []), ...(profile.height === null ? ["height"] : []), ...looks.filter((each) => each === "expression")];
  if (open.length === 0 && TRAIT_NAMES.every((trait) => traits[trait] !== "auto") && known === draft) return draft;
  const free = (all: readonly string[]) => all.filter((each) => !open.includes(each)); // a lock on nothing holds nothing
  const next = renew({ ...edit(known, { profile: settle(known.profile) }, words, extras), locks: free(locks), edited: free(edited) }, open, around, false);
  // With a town that isn't in the list, the country is still known.
  const at = next.profile.country ? next : edit(next, { profile: { country: countryOf(next.profile.nationalities[0])?.code ?? null } }, words, extras);
  return { ...at, locks };
}

/** Somebody who is in the studio already, with her automatic looks written down. She stays exactly as she was. */
export const written = (draft: Draft): Draft => {
  const { look, scene } = draft.prefs;
  return { ...draft, profile: settle(draft.profile), prefs: look.expression === "auto" && !scene?.expression ? { ...draft.prefs, look: { ...look, expression: "natural" } } : draft.prefs };
};

/** A change by hand. Choosing a place fills in the rest of it, so that it stays one real place. */
export function fill(draft: Draft, next: { name?: string; profile?: Partial<Profile>; expression?: string }, { random = Math.random, words = [], extras = [] }: Around = {}): Draft {
  const { profile = {}, expression } = next;
  const traits = profile.traits ? TRAIT_NAMES.filter((trait) => profile.traits![trait] !== draft.profile.traits[trait]) : [];
  const fields = [...(next.name !== undefined ? ["name"] : []), ...["country", "region", "city", "age", "height"].filter((each) => each in profile), ...traits, ...(expression !== undefined ? ["expression"] : [])];
  let changed = edit(draft, { name: next.name, profile, ...(expression !== undefined && { prefs: { look: { ...draft.prefs.look, expression } } }) }, words, extras);
  // What was emptied is open again.
  const open = (field: string) => (field === "name" ? changed.name.trim() === "" : field === "expression" ? expression === "auto" : TRAIT_NAMES.includes(field as Trait) ? changed.profile.traits[field as Trait] === "auto" : !changed.profile[field as "city"]);
  const free = (all: readonly string[], fields: readonly string[]) => all.filter((each) => !fields.includes(each));
  changed = { ...changed, edited: [...free(draft.edited, fields), ...fields.filter((each) => !open(each))] };
  // A country or a region that doesn't have the rest of the place gets another rest.
  const { country, region, city } = changed.profile;
  const home = countryOf(country ?? "");
  const below = "country" in profile && !profile.city ? ["region", "city"] : "region" in profile && !profile.city ? ["city"] : [];
  if (below.length > 0 && country && home && !home.cities.some((each) => each.region === region && each.city === city) && (below.length === 2 || home.cities.some((each) => each.region === region))) {
    const stays = new Set(PLACE.filter((each) => !below.includes(each)));
    const place = somewhere(changed.profile, stays, random);
    changed = { ...changed, locks: free(changed.locks, below), edited: free(changed.edited, below) };
    if (place) changed = edit(changed, { profile: place }, words, extras);
  }
  // "Automatic" is a wish for some value, so it gets one at once.
  const automatic = [...traits, ...(expression !== undefined ? ["expression"] : [])].filter(open);
  return automatic.length > 0 ? { ...renew({ ...changed, locks: free(changed.locks, automatic) }, automatic, { random, words, extras }, false), locks: changed.locks } : changed;
}

/** Remembers what was changed by hand in the other form, so that this one leaves it alone. */
export function mark(before: Draft, after: Draft): Draft {
  const all = ({ name, profile, prefs }: Draft): Record<string, unknown> => ({ ...prefs.look, ...profile.traits, name, nationality: profile.nationalities.join(), country: profile.country, region: profile.region, city: profile.city, age: profile.age, height: profile.height, accessories: profile.accessories.join() });
  const [old, now] = [all(before), all(after)];
  const changed = Object.keys(now).filter((key) => old[key] !== now[key]);
  return { ...after, edited: [...after.edited.filter((each) => !changed.includes(each)), ...changed.filter((each) => now[each] !== "auto" && now[each] !== "" && now[each] !== null && each !== "nationality")] };
}

/** Somebody new, except for what is locked. How she looks has nothing to do with where she is from. */
export function randomWoman(draft: Draft, random: Random = Math.random, words: readonly string[] = [], extras: readonly Extra[] = []): Draft {
  const locked = new Set(draft.locks);
  const look: Look = surprise(draft.prefs.look, random);
  if (locked.has("style")) look.style = draft.prefs.look.style;
  for (const choice of Object.keys(CHOICES) as Choice[]) if (locked.has(choice)) look[choice] = draft.prefs.look[choice];
  const { profile } = draft;
  const next = renew({ ...draft, edited: [] }, ["nationality", ...REST].filter((each) => each !== "photograph" && each !== "expression"), { random, words, extras }, false);
  return edit(next, {
    profile: {
      occupation: locked.has("occupation") ? profile.occupation : one(OCCUPATIONS.filter((each) => each !== "Retired"), random),
      personality: locked.has("personality") ? profile.personality : [one(Object.keys(PERSONALITY) as Personality[], random)],
    },
    prefs: { look },
  }, words, extras);
}

/** Fills in whatever is still open, and writes down what "Automatic" stands for. What was chosen stays. */
export function complete(draft: Draft, random: Random = Math.random, words: readonly string[] = [], extras: readonly Extra[] = []): Draft {
  const locked = new Set(draft.locks);
  const { profile } = draft;
  const open = settle(profile, (trait) => locked.has(trait));
  const nationality = profile.nationalities[0] ?? profile.country;
  return edit(draft, {
    name: draft.name.trim() || fullName(nationality, random),
    profile: { ...open, age: profile.age ?? 30, height: profile.height ?? 168, personality: profile.personality.length > 0 || locked.has("personality") ? profile.personality : [one(["confident", "warm", "calm", "cheerful"] as const, random)] },
  }, words, extras);
}

/** The whole profile from the user's own example. */
export function example(uuid: string): Draft {
  const profile: Profile = { ...NEW_PROFILE, nationalities: ["ES"], country: "ES", region: "Andalusia", city: "Seville", age: 32, height: 172, roll: 1, traits: { ...NEW_PROFILE.traits, hair: "dark-brown", length: "long", hairstyle: "wavy", eyes: "green", body: "athletic", skin: "olive", face: "oval", brows: "natural", lips: "full", makeup: "natural" } };
  return { ...newDraft(uuid), name: "Lucía", profile, prefs: { ...NEW_PREFS, look: { ...AUTO_LOOK, clothing: "white-summer-dress", location: "plaza-espana", lighting: "golden-hour", camera: "full-frame", expression: "natural-smile" } } };
}

/** What stays automatic is said with the traits it stands for. */
export const standsFor = (profile: Profile) => { const found = resolved(profile); return Object.fromEntries(TRAIT_NAMES.map((trait) => [trait, profile.traits[trait] === "auto" ? found[trait] : null])); };
