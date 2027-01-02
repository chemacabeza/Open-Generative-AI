import { describe, expect, it } from "vitest";
import { COUNTRIES, nationalityOf } from "@/lib/countries";
import { against, DETAIL_NAMES, DETAILS, detailTexts, NO_DETAILS, usualOf, type Detail } from "@/lib/details";
import { APPEARANCE, canRenew, conflicts, edit, everything, fill, fillFrom, fromNationality, HAIRDO, MOOD, newDraft, PLACE, readDraft, ready, renew, surpriseMe, written, type Draft } from "@/lib/draft";
import { LANGUAGES, languageFor, languageOptions, languagesOf } from "@/lib/languages";
import { MAX_PROMPT_LENGTH, type LocalModel } from "@/lib/models";
import { joinName, nameParts, NEW_PROFILE, profileProblem, readProfile, resolved, restOf, TRAIT_NAMES, TRAITS, type Profile } from "@/lib/profile";
import { change, CHOICES, configure, EXPRESSION, GAZE, HEAD, NEW_PREFS, readPrefs, type WomanPrefs } from "@/lib/women";
import { faceOf, skinnedWords, whoWords } from "@/lib/wording";

// What "Create a Woman" adds to a character: a language, both names, finer points, a mood, and suggestions that can be repeated.

const XL: LocalModel = { id: "xl", name: "RealVisXL_V5.0_fp16", path: "", family: "sdxl", variant: "standard", size: 1, sha256: null, source: null, available: true };
const start = () => newDraft("11111111-1111-4111-8111-111111111111", 5);
const chosen = (code: string, draft = start()) => fromNationality(fill(draft, { profile: { nationalities: [code] } }));
const made = (profile: Profile, prefs: WomanPrefs = NEW_PREFS) => configure({ id: start().id, loras: [], profile }, prefs, [XL])!;
/** How strongly a skin color is said of the woman herself, how little her nationality counts, and the color itself. */
const STRENGTH: Record<string, [skinned: string, origin: string, color: string]> = {
  porcelain: ["pale-skinned woman:1.3", "0.2", "very fair porcelain skin:1.25"], fair: ["very fair-skinned woman:1.3", "0.2", "fair skin:1.25"], light: ["fair-skinned woman:1.25", "0.2", "light skin:1.2"],
  beige: ["light beige-skinned woman:1.25", "0.2", "light medium beige skin:1.3"], olive: ["light tan-skinned woman:1.25", "0.2", "light tan olive skin:1.3"], tan: ["tan-skinned woman:1.25", "0.2", "tanned skin:1.2"],
  brown: ["brown-skinned woman:1.25", "0.2", "brown skin:1.25"], "dark-brown": ["dark-skinned woman:1.35", "0.2", "dark brown skin:1.3"], deep: ["very dark-skinned woman:1.45", "0.2", "very dark deep ebony skin:1.4"],
};
const SOME = ["ES", "MX", "BR", "JP", "CN", "KR", "IN", "NG", "KE", "EG", "MA", "SE", "PL", "RU", "TR", "IR", "FR", "DE", "IT", "US", "AU", "VN", "PH", "ET", "PE"];

describe("where she is from", () => {
  it("suggests a name, a place and a native language that agree, for 25 nationalities", () => {
    for (const code of SOME) {
      const country = COUNTRIES.find((each) => each.code === code)!;
      for (let count = 0; count < 8; count++) {
        const { name, profile } = chosen(code);
        const { first, last } = nameParts(name, profile);
        expect([first, last].every(Boolean), `${code}: ${name}`).toBe(true);
        expect(joinName(first, last, profile)).toBe(name);
        expect(country.cities).toContainEqual({ city: profile.city, region: profile.region });
        expect(languagesOf(code), code).toContain(profile.language);
      }
    }
  });
  it("knows a language for every nationality, and every one can be searched", () => {
    for (const { code } of COUNTRIES) expect(languagesOf(code).length, code).toBeGreaterThan(0);
    expect(LANGUAGES.length).toBeGreaterThan(100);
    expect(new Set(LANGUAGES).size).toBe(LANGUAGES.length);
    expect(languageFor({ nationalities: ["ES"], country: "ES", region: "Andalusia" })).toBe("Spanish");
    expect(languageFor({ nationalities: ["CA"], country: "CA", region: "Quebec" })).toBe("French");
    expect(languageFor({ nationalities: ["JP"], country: "CA", region: "Quebec" })).toBe("Japanese"); // she lives there, and grew up elsewhere
    expect(languageFor({ nationalities: ["Atlantean"], country: null, region: "" })).toBe("");
    expect(languageOptions("CH").slice(0, 2).map(({ language }) => language)).toEqual(["German", "French"]);
    for (const key of ["BE/Wallonia", "BE/Brussels-Capital", "CA/Quebec", "CN/Guangdong"]) { const [code, region] = key.split("/"); expect(COUNTRIES.find((each) => each.code === code)!.cities.some((each) => each.region === region), key).toBe(true); }
  });
  it("changes the language with the nationality, unless it was chosen", () => {
    let draft = fill(chosen("ES"), { profile: { nationalities: ["JP"] } });
    expect(draft.profile.language).toBe("Japanese");
    draft = fill(draft, { profile: { language: "Basque" } });
    expect(draft.edited).toContain("language");
    expect(everything(draft).profile.language).toBe("Basque");
  });
  it("splits names as they are written there, and believes what the user typed", () => {
    const at = (name: string, code: string, given: string | null = null) => nameParts(name, { nationalities: [code], given });
    expect(at("Alba Navarro", "ES")).toEqual({ first: "Alba", last: "Navarro" });
    expect(at("Tanaka", "JP")).toEqual({ first: "Tanaka", last: "" });
    expect(at("Kim Ji-woo", "KR")).toEqual({ first: "Ji-woo", last: "Kim" }); // the family name first
    expect(at("María del Carmen García López", "ES", "María del Carmen")).toEqual({ first: "María del Carmen", last: "García López" });
    expect(joinName("Ji-woo", "Kim", { nationalities: ["KR"] })).toBe("Kim Ji-woo");
    for (const first of ["Ana ", "Ana M", ""]) expect(nameParts(joinName(first, "Solano", { nationalities: ["ES"] }), { nationalities: ["ES"], given: first }).first).toBe(first); // while typing
  });
  it("avoids the names of women who are here", () => {
    const taken: string[] = [];
    for (let count = 0; count < 60; count++) taken.push(renew(chosen("IS"), ["name"], { taken }).name);
    expect(new Set(taken).size).toBe(60);
  });
});

describe("how she looks", () => {
  const consistent = ({ profile }: Draft) => Object.keys(conflicts(profile));
  it("fills in every finer point, and nothing contradicts anything", () => {
    for (let count = 0; count < 500; count++) for (const next of [chosen("ES"), everything(start())]) {
      expect(DETAIL_NAMES.filter((each) => next.profile.details[each] === "auto")).toEqual([]);
      expect(MOOD.filter((each) => next.prefs.look[each as "gaze"] === "auto")).toEqual([]);
      expect(consistent(next)).toEqual([]);
      const { length, hairstyle } = next.profile.traits;
      if (length === "pixie" || length === "short") expect(["ponytail", "bun", "braid", "half-up"]).not.toContain(hairstyle);
      expect(profileProblem(next.profile)).toBeNull();
    }
  });
  it("doesn't come from the nationality", () => {
    const seeded = (code: string, seed: number) => renew({ ...start(), seed, profile: { ...start().profile, nationalities: [code] } }, APPEARANCE).profile;
    for (let seed = 0; seed < 50; seed++) {
      const [a, b] = [seeded("SE", seed), seeded("NG", seed)];
      expect([a.traits, a.details]).toEqual([b.traits, b.details]);
    }
  });
  it("repairs what a change contradicts, and keeps what was chosen or locked", () => {
    const base = ready(start());
    const long: Draft = { ...base, profile: { ...base.profile, age: 50, height: 160, traits: { ...base.profile.traits, hair: "brown", length: "very-long", hairstyle: "bun", body: "average" }, details: { ...base.profile.details, highlights: "balayage", skinTexture: "mature", proportions: "petite" } } };
    expect(consistent(long)).toEqual([]);
    const cut = (draft: Draft) => fill(draft, { profile: { traits: { ...draft.profile.traits, length: "pixie" } } });
    expect(cut(long).profile).toMatchObject({ traits: { length: "pixie", hairstyle: "straight" }, details: { highlights: "none" } });
    const held = cut({ ...long, locks: ["hairstyle"], edited: ["highlights"] });
    expect(held.profile).toMatchObject({ traits: { length: "pixie", hairstyle: "bun" }, details: { highlights: "balayage" } });
    expect(consistent(held).sort()).toEqual(["hairstyle", "highlights"]); // the form says so, and the picture leaves them out
    expect(made(held.profile).prompt).not.toMatch(/balayage|bun/);
    expect(fill(long, { profile: { age: 20 } }).profile.details.skinTexture).toBe(usualOf("skinTexture"));
    for (let count = 0; count < 80; count++) expect(["pixie", "short"]).not.toContain(renew({ ...long, locks: ["hairstyle"] }, APPEARANCE).profile.traits.length);
  });
  it("has each button change its own part only", () => {
    const draft = chosen("IT");
    const same = (a: Draft, b: Draft, fields: readonly string[]) => {
      const all = ({ name, profile, prefs }: Draft): Record<string, unknown> => ({ name, ...profile, ...profile.traits, ...profile.details, ...prefs.look, traits: 0, details: 0, roll: 0, given: 0 });
      const [x, y] = [all(a), all(b)];
      expect(Object.keys(x).filter((key) => !fields.includes(key) && JSON.stringify(x[key]) !== JSON.stringify(y[key]))).toEqual([]);
    };
    for (let count = 0; count < 60; count++) {
      same(draft, renew(draft, ["name"]), ["name"]);
      same(draft, renew(draft, PLACE), [...PLACE, "language"]);
      same(draft, renew(draft, MOOD), MOOD);
      same(draft, renew(draft, HAIRDO), HAIRDO);
      same(draft, renew(draft, APPEARANCE), APPEARANCE);
    }
  });
  it("keeps what is locked or was filled in by hand, whatever is pressed", () => {
    let draft = chosen("ES");
    draft = fill(draft, { profile: { details: { ...draft.profile.details, freckles: "none" } } });
    draft = fill(draft, { profile: { details: { ...draft.profile.details, freckles: "many" }, occupation: "Pilot", personality: ["calm"] }, look: { gaze: "distance" } });
    draft = { ...draft, locks: ["nose", "language", "head", "nationality", "clothing"] };
    const { nose, freckles } = draft.profile.details;
    for (let count = 0; count < 60; count++) for (const next of [fromNationality(draft), everything(draft), surpriseMe(draft), fillFrom(draft), renew(draft, APPEARANCE), renew(draft, MOOD)]) {
      expect(next.profile).toMatchObject({ nationalities: ["ES"], occupation: "Pilot", personality: ["calm"], language: draft.profile.language, details: { nose, freckles } });
      expect(next.prefs.look).toMatchObject({ gaze: "distance", head: draft.prefs.look.head, clothing: draft.prefs.look.clothing });
    }
    expect(canRenew({ ...draft, locks: [...MOOD] }, MOOD)).toBe(false);
  });
  it("asks for 15 expressions, a gaze and a head position, each in its own words", () => {
    for (const label of ["Natural", "Smiling", "Gentle smile", "Happy", "Laughing", "Serious", "Sad", "Thoughtful", "Confident", "Elegant", "Shy", "Surprised", "Relaxed", "Mysterious", "Friendly"]) expect(Object.values(EXPRESSION).map((each) => each.label)).toContain(label);
    const { profile } = chosen("PT");
    const say = (look: object) => made(profile, { ...NEW_PREFS, look: { ...NEW_PREFS.look, ...look } }).prompt;
    for (const [choice, all] of Object.entries({ expression: EXPRESSION, gaze: GAZE, head: HEAD })) for (const [key, { text }] of Object.entries(all)) expect(say({ [choice]: key }), key).toContain(text);
    expect(say({ gaze: "down" })).not.toContain("looking at the camera");
    expect(say({ gaze: "camera", pose: "away" })).not.toContain("looking away from the camera");
  });
});

describe("suggestions with a seed", () => {
  it("are the same every time, and others with another seed", () => {
    const person = ({ name, profile, prefs }: Draft) => JSON.stringify([name, profile, prefs]);
    for (const press of [fromNationality, everything, surpriseMe, (draft: Draft) => renew(draft, HAIRDO)]) {
      const draft = { ...chosen("FR"), seed: 42 };
      const once = press(draft);
      expect(person(press(draft))).toBe(person(once));
      expect(person(press(once))).toBe(person(once)); // also after it was pressed
      if (press !== fromNationality) continue;
      expect(person(press({ ...chosen("FR"), seed: 42 }))).toBe(person(once)); // and from somebody else
      expect(person(press({ ...draft, seed: 43 }))).not.toBe(person(once));
    }
    expect(readDraft(JSON.stringify({ ...start(), seed: 42 }))!.seed).toBe(42);
    for (const seed of ["42", -1, 1.5, undefined]) expect(readDraft(JSON.stringify({ ...start(), seed }))!.seed).toBeNull();
  });
  it("still never make anybody younger than 18", () => {
    for (let seed = 0; seed < 400; seed++) expect(everything({ ...start(), seed }).profile.age).toBeGreaterThanOrEqual(18);
  });
});

describe("the prompt", () => {
  it("says what is unusual, and nothing about the rest", () => {
    const { profile } = chosen("ES");
    const plain = { ...profile, age: 50, height: 160, traits: { ...profile.traits, hair: "brown", length: "long", hairstyle: "wavy", body: "average" }, details: Object.fromEntries(DETAIL_NAMES.map((each) => [each, usualOf(each)])) as Profile["details"] };
    expect(Object.values(detailTexts(plain.details, restOf(plain))).filter((each, at) => each && DETAIL_NAMES[at] !== "eyeShape")).toEqual([]);
    for (const each of DETAIL_NAMES) for (const [key, { text }] of Object.entries(DETAILS[each] as Record<string, { text: string }>)) {
      const setup = made({ ...plain, details: { ...plain.details, [each]: key } });
      if (text && !against(each, key, restOf(plain))) expect(setup.prompt, `${each}: ${key}`).toContain(text);
    }
  });
  it("keeps the face for a close picture, and the body for a far one", () => {
    const { profile } = chosen("ES");
    const her = { ...profile, height: 175, details: { ...NO_DETAILS, freckles: "many", "long-legs": 1, proportions: "long-legs" } as unknown as Profile["details"] };
    const far = made(her, { ...NEW_PREFS, look: { ...NEW_PREFS.look, camera: "full-body" } });
    expect(far.prompt).toContain("long legs");
    expect(far.prompt).not.toContain("freckles"); // they would bring the camera closer
    expect(far.settings.face!.prompt).toContain("many freckles"); // the pass over her face knows them
  });
  it("keeps one's own text while every other choice is worked into it", () => {
    let draft = chosen("ES");
    draft = fill(draft, { profile: { details: { ...NO_DETAILS, freckles: "subtle" }, age: 30 }, look: { camera: "professional" } });
    const { automatic } = made(draft.profile, draft.prefs);
    draft = edit(draft, { prefs: { prompt: automatic.replace("realistic skin texture", "a red bicycle beside her"), negative: "my own words" } });
    draft = fill(draft, { profile: { details: { ...draft.profile.details, freckles: "many" } } });
    draft = fill(draft, { look: { gaze: "distance" } });
    expect(draft.prefs.prompt).toMatch(/many freckles across the face/);
    expect(draft.prefs.prompt).not.toContain("subtle freckles");
    for (const each of ["a red bicycle beside her", "gazing into the distance"]) expect(draft.prefs.prompt).toContain(each);
    draft = edit(draft, { prefs: change(draft.prefs, [], { custom: "light rain. " }, { profile: draft.profile, invented: true }) });
    expect(draft.prefs.prompt).toMatch(/light rain\.$/);
    draft = edit(draft, { prefs: change(draft.prefs, [], { custom: "snow" }, { profile: draft.profile, invented: true }) });
    expect(draft.prefs.prompt).toContain("snow");
    expect(draft.prefs.prompt).not.toContain("rain");
    expect(made(draft.profile, draft.prefs).settings.negativePrompt).toBe("my own words");
    expect(made(draft.profile, { ...draft.prefs, prompt: null, negative: null })).toMatchObject({ prompt: expect.stringContaining("snow"), settings: { negativePrompt: expect.stringContaining("child, teenager, underage") } });
  });
  it("always fits, and always asks for clothes and for an adult", () => {
    for (let count = 0; count < 300; count++) {
      const { profile, prefs } = surpriseMe(start());
      const { prompt, settings } = made(profile, { ...prefs, improved: true, custom: "x".repeat(500) });
      expect(prompt.length).toBeLessThanOrEqual(MAX_PROMPT_LENGTH);
      expect(prompt).toMatch(/wearing /);
      expect(settings.negativePrompt).toContain("underage");
    }
    expect(readPrefs({ custom: "x".repeat(900) }).custom).toHaveLength(500);
  });
});

describe("whoever was made before", () => {
  const old = { nationalities: ["ES"], country: "ES", region: "Andalusia", city: "Seville", age: 32, height: 172, occupation: "", personality: [], traits: Object.fromEntries(TRAIT_NAMES.map((each) => [each, "auto"])), accessories: [], context: true, roll: 7 };
  it("stays as she was: the same words, the same face, and nothing new about her", () => {
    const profile = readProfile(old);
    expect(profile).toMatchObject({ language: "", given: null, details: NO_DETAILS });
    const { automatic, prompt } = made(profile);
    expect(prompt).toBe(automatic);
    const [skinned, origin, color] = STRENGTH[resolved(profile).skin!];
    expect(prompt.startsWith(`A photorealistic professional portrait of (a ${skinned}), (${color}), (a 32-year-old Spanish woman from Seville, Andalusia, Spain:${origin}), `), prompt).toBe(true);
    for (const part of [resolved(profile).hair!.replace("-", " ").split(" ").pop()!, "about 172 cm tall"]) expect(prompt).toContain(part);
    const found = resolved(profile);
    expect(faceOf(profile)).toBe(JSON.stringify([32, ["ES"], ...TRAIT_NAMES.filter((each) => each !== "body" && each !== "makeup").map((each) => found[each])])); // so her portrait still counts as hers
    const opened = written({ ...start(), name: "Ana", profile });
    expect(opened.profile).toMatchObject({ language: "", details: NO_DETAILS });
    expect(faceOf(opened.profile)).toBe(faceOf(profile));
    expect(made(opened.profile).prompt).toBe(made(profile).prompt);
    expect(fill(opened, { profile: { age: 40 } }).profile).toMatchObject({ language: "", details: NO_DETAILS });
    expect(Object.keys(readPrefs({ look: { expression: "happy" } }).look)).toEqual(expect.arrayContaining(Object.keys(CHOICES)));
  });
  it("gets only what is valid", () => {
    expect(readProfile({ details: { nose: "button", jawline: "purple", toString: "x" }, language: " <b>Spanish ", given: 5 })).toMatchObject({ details: { nose: "button", jawline: "auto" }, language: "bSpanish", given: null });
    expect(readProfile({})).toEqual(NEW_PROFILE);
    const { profile } = chosen("JP");
    expect(readProfile(JSON.parse(JSON.stringify(profile)))).toEqual(profile); // as it comes back from the database
    expect(Object.keys(DETAILS).filter((each) => each in TRAITS || each in CHOICES)).toEqual([]); // a lock means one field
    for (const each of Object.keys(DETAILS) as Detail[]) expect(against(each, usualOf(each), { age: 18, height: 200, hair: "white", length: "pixie", hairstyle: "slicked", body: "plus-size" })).toBeNull();
  });
});

describe("what an independent review found", () => {
  const own = (prompt: string, more: Partial<WomanPrefs> = {}): WomanPrefs => ({ ...NEW_PREFS, prompt, ...more });
  it("typing instructions never cuts into the user's own text", () => {
    const { profile } = chosen("ES");
    const text = "My own text about rain, a cat on a wall.";
    let prefs = own(text);
    const typed = "a cat, light rain, long hair";
    const steps = [...Array.from({ length: typed.length }, (_, at) => typed.slice(0, at + 1)), ...Array.from({ length: typed.length }, (_, at) => typed.slice(0, typed.length - at - 1))];
    for (const custom of steps) {
      prefs = change(prefs, [], { custom }, { profile, invented: true });
      expect(prefs.prompt).toContain("My own text about rain, a cat on a wall");
    }
    expect(prefs.prompt).toBe(text);
  });
  it("taking back one choice leaves the words of another", () => {
    const { profile, ...draft } = chosen("ES");
    let now: Draft = { ...draft, profile: { ...profile, height: 165, traits: { ...profile.traits, body: "curvy" }, details: NO_DETAILS } };
    now = edit(now, { prefs: { prompt: made(now.profile, now.prefs).automatic } });
    for (const proportions of ["wide-hips", "balanced"]) now = fill(now, { profile: { details: { ...now.profile.details, proportions } } });
    expect(now.prefs.prompt).toContain("curvy hourglass figure with wide hips");
  });
  it("names keep their parts when the nationality changes", () => {
    let draft = fill(chosen("ES"), { name: "Ana García", profile: { given: "Ana" } });
    draft = fill(draft, { profile: { nationalities: ["CN"] } });
    expect(nameParts(draft.name, draft.profile)).toEqual({ first: "Ana", last: "García" });
  });
  it("clothes and places in one's own words stay", () => {
    const base = chosen("ES");
    const draft: Draft = { ...base, prefs: { ...base.prefs, look: { ...base.prefs.look, clothing: "auto", location: "auto", background: "auto" }, scene: { clothing: "a green silk blouse", location: "in a small bookshop" } } };
    for (let count = 0; count < 40; count++) for (const next of [fromNationality(draft), everything(draft), surpriseMe(draft)]) expect(made(next.profile, next.prefs).prompt).toMatch(/a green silk blouse.*in a small bookshop/);
  });
  it("a text without weights gets none, as FLUX needs", () => {
    const base = chosen("ES");
    const draft: Draft = { ...base, profile: { ...base.profile, traits: { ...base.profile.traits, eyes: "brown" } }, prefs: own("A portrait of a woman, brown eyes, in a garden.") };
    const next = fill(draft, { profile: { traits: { ...draft.profile.traits, eyes: "green" } } });
    expect(next.prefs.prompt).toBe("A portrait of a woman, green eyes, in a garden.");
  });
  it("an unrelated change leaves the face of whoever was there before", () => {
    const old = readProfile({ nationalities: ["ES"], age: 30, traits: { length: "short", hairstyle: "bun" }, roll: 4 });
    const next = fill(written({ ...start(), name: "Ana", profile: old }), { profile: { occupation: "Pilot" } });
    expect(next.profile.traits).toMatchObject({ length: "short", hairstyle: "bun" });
    expect(faceOf(next.profile)).toBe(faceOf(old));
    expect(faceOf(renew(next, ["name"]).profile)).toBe(faceOf(old)); // also when only her name is missing
  });
  it("the longest text that can be chosen is still accepted", () => {
    for (let count = 0; count < 1500; count++) {
      const { profile, prefs } = surpriseMe(start());
      const most = { ...profile, personality: ["adventurous", "mysterious", "confident"], accessories: ["glasses", "scarf", "hat"], occupation: "Fashion designer" } as Profile;
      const { prompt } = made(most, { ...prefs, improved: true, custom: "x".repeat(499) });
      expect(prompt.length).toBeLessThanOrEqual(MAX_PROMPT_LENGTH);
      expect(prompt).toContain("x".repeat(499));
    }
  });
  it("a full-body picture asks for all of her, and not for a headshot", () => {
    const { profile } = chosen("JP");
    const { prompt } = made(profile, { ...NEW_PREFS, look: { ...NEW_PREFS.look, style: "professional", camera: "full-body" } });
    expect(prompt).toMatch(/\(full-body photograph, head to toe, wide shot:1\.4\) of .*\(legs, feet and shoes on the floor visible:1\.2\), space above her head and below her shoes, /);
    expect(prompt).not.toMatch(/headshot|eyes[^,]*:1\.2/);
  });
  it("gives all of somebody invented a tall picture, and nobody else", () => {
    const { profile } = chosen("JP");
    const look = (camera: string) => ({ ...NEW_PREFS.look, camera });
    const shape = (prefs: Partial<WomanPrefs>) => made(profile, { ...NEW_PREFS, ...prefs }).ratio;
    expect(shape({ look: look("full-body") })).toBe("9:16");
    for (const camera of ["professional", "close-up", "half-body", "selfie"]) expect(shape({ look: look(camera) }), camera).toBe("2:3");
    for (const ratio of ["1:1", "2:3", "16:9"]) for (const camera of ["full-body", "professional"]) expect(shape({ ratio, look: look(camera) })).toBe(ratio); // a size that was chosen stays
    const lora = { sha256: "a".repeat(64), name: "sofia", family: "sdxl", words: ["sofiaazl woman"], strength: 0.7 } as never;
    const trained = configure({ id: "lora-sofia", loras: [lora], profile: null }, { ...NEW_PREFS, look: look("full-body") }, [XL])!;
    expect(trained.ratio).toBe("2:3");
    expect(trained.prompt).not.toMatch(/feet and shoes|:1\.\d/);
  });
  it("keeps feet out of every picture that isn't of all of her", () => {
    const { profile } = chosen("NG");
    for (const camera of ["professional", "close-up", "half-body", "selfie", "full-body"]) {
      const { prompt, settings } = made(profile, { ...NEW_PREFS, look: { ...NEW_PREFS.look, camera } });
      expect(/feet and shoes on the floor visible:1\.2\), space above her head/.test(prompt), camera).toBe(camera === "full-body");
      expect(/cut off at the knees, feet out of frame/.test(settings.negativePrompt!), camera).toBe(camera === "full-body");
    }
  });
  it("keeps black hair black, and shows many freckles", () => {
    const { profile } = chosen("MX");
    const her = { ...profile, age: 60, traits: { ...profile.traits, hair: "black", length: "long", hairstyle: "straight" }, details: { ...NO_DETAILS, freckles: "many" } } as Profile;
    const { prompt, settings } = made(her);
    expect(prompt).toContain("(long straight black hair:1.3)");
    expect(prompt).toContain("many freckles across the face");
    expect(settings.face!.prompt).toContain("(many freckles across the face:1.3)");
    for (const each of ["brown hair", "blonde hair", "gray hair"]) expect(settings.negativePrompt!.split(", ")).toContain(each);
  });
  it("says a skin color of the woman herself, before a nationality can decide it", () => {
    for (const code of ["PT", "NG", "JP", "NO", "IN"]) for (const skin of Object.keys(TRAITS.skin)) {
      const { profile } = chosen(code);
      const her = { ...profile, traits: { ...profile.traits, skin, hair: "red", eyes: "green" }, details: NO_DETAILS } as Profile;
      const [hers, weight, words] = STRENGTH[skin];
      for (const camera of ["professional", "close-up", "half-body", "full-body"]) {
        const { prompt, settings } = made(her, { ...NEW_PREFS, look: { ...NEW_PREFS.look, camera } });
        for (const text of [prompt, settings.face!.prompt]) {
          const [skinned, origin, color, hair] = [`${hers})`, `${nationalityOf(code)} woman`, `(${words})`, "copper red hair"].map((each) => text.indexOf(each));
          expect(skinned).toBeGreaterThan(0);
          expect([color > skinned, origin > color, hair > origin]).toEqual([true, true, true]);
          expect(/\(an? \d+-year-old [^()]*:([\d.]+)\)/.exec(text)?.[1]).toBe(weight); // where she is from counts least
          expect(text).not.toMatch(/\([^)]*\(/); // no weight inside another
          expect(/copper red hair[^()]*:1\.45\)/.test(text)).toBe(["brown", "dark-brown", "deep"].includes(skin));
        }
        expect(settings.negativePrompt).toContain("green eyeshadow");
      }
    }
  });
  it("says her skin once more at the end, and avoids what a nationality would bring, with weights", () => {
    for (const code of ["NG", "JP", "SE"]) for (const skin of Object.keys(TRAITS.skin)) {
      const { profile } = chosen(code);
      const her = { ...profile, traits: { ...profile.traits, skin } } as Profile;
      const dark = ["dark-brown", "deep"].includes(skin);
      for (const camera of ["professional", "close-up", "half-body", "full-body"]) {
        const { prompt, settings } = made(her, { ...NEW_PREFS, look: { ...NEW_PREFS.look, camera } });
        expect(prompt).toMatch(camera === "close-up" ? / skin on her face and neck:1\.2\)\.$/ : / skin on her face, neck, arms and hands:1\.2\)\.$/);
        expect(settings.face!.prompt).toMatch(/ skin on her face and neck:1\.2\)\.$/);
        expect(prompt.match(/ skin on her face/g)).toHaveLength(1);
        for (const text of [settings.negativePrompt!, settings.face!.negative]) {
          const phrases = text.replace(/\.$/, "").split(", ");
          expect(new Set(phrases).size).toBe(phrases.length);
          for (const each of phrases) expect(each).toMatch(/^(?:[^():]+|\([^():]+:[\d.]+\))$/); // each has its own weight, so a list can be split at its commas
          if (dark) expect(phrases).toEqual(expect.arrayContaining(["(pale skin:1.4)", "(light skin:1.4)"]));
          else if (!["tan", "brown"].includes(skin)) expect(phrases).toContain("(a dark-skinned woman:1.5)");
          expect(/dark[a-z -]*skin/.test(text)).toBe(!dark && !["tan", "brown"].includes(skin)); // never against her own color
        }
      }
      const flux = configure({ id: start().id, loras: [], profile: her }, NEW_PREFS, [{ ...XL, id: "flux", name: "flux1-dev", family: "flux", variant: "flux-dev" }])!;
      for (const text of [flux.prompt, flux.settings.negativePrompt!]) expect(text).not.toMatch(/[()]|:\d\.| on her face/);
    }
  });
  it("replaces a weight that a text had already, instead of putting one into another", () => {
    const { profile, ...rest } = chosen("PT");
    const her = { ...profile, traits: { ...profile.traits, skin: "dark-brown" } } as Profile;
    const old = { ...NEW_PREFS, prompt: "A portrait of (a 30-year-old Portuguese woman:1.15), (dark brown skin:1.15), a red bicycle beside her." };
    const next = fill({ ...rest, profile: her, prefs: old }, { profile: { traits: { ...her.traits, skin: "fair" } } });
    expect(next.prefs.prompt).toBe("A portrait of (a 30-year-old Portuguese woman:1.15), (fair skin:1.25), a red bicycle beside her.");
  });
  describe("a text of the user's own, in every form it can have", () => {
    const { profile: any, ...rest } = chosen("PT");
    const her = { ...any, country: "PT", city: "Faro", region: "Algarve", age: 30, height: 168, accessories: [], personality: [], occupation: "", details: NO_DETAILS, traits: { ...any.traits, skin: "dark-brown", hair: "red", length: "long", hairstyle: "wavy", eyes: "green" } } as Profile;
    const now = made(her).prompt.replace("realistic skin texture", "a red bicycle beside her");
    const who = "a 30-year-old Portuguese woman from Faro, Algarve, Portugal";
    const [skinned, origin] = whoWords(her, true);
    const again = ", (dark skin on her face, neck, arms and hands:1.2)";
    const first = `${skinned}, (dark brown skin:1.3), ${origin}`;
    const before = now.replace(again, "");
    const earlier = before.replace(first, `(${who}:1.15)`).replace("(long wavy copper red hair:1.45), (green eyes, green irises:1.35)", "(green eyes:1.35), (long wavy copper red hair:1.2), (dark brown skin:1.15)");
    const plain = (text: string) => text.replace(/\(([^()]*):[\d.]+\)/g, "$1");
    const released = before.replace(first, `(a dark-skinned woman:1.25), (${who}:0.8), (dark brown skin:1.3)`); // 2027-01-01
    const merged = before.replace(first, `(a dark-skinned woman:1.35), (${who}:0.5), (dark brown skin:1.3)`); // 2027-01-02
    const texts = { now, earlier, released, merged, "merged, without weights": plain(merged), "now, without weights": plain(now), "earlier, without weights": plain(earlier), "now, with weights of her own": now.replace(/:1\.\d+\)/g, ":1.1)") };
    const step = (draft: Draft, profile: Partial<Profile>) => fill(draft, { profile });
    const sound = (text: string) => {
      expect(text.match(/year-old/g)).toHaveLength(1);
      expect(text).toContain("a red bicycle beside her");
      expect(text).not.toMatch(/\([^)]*\(|\(:|, ,|photorealistic.*photorealistic/);
    };
    it.each(Object.entries(texts))("%s", (_, prompt) => {
      expect(earlier).toContain(`(${who}:1.15)`);
      expect(now).toContain(`${first}, `);
      expect(now).toContain(again);
      expect(released).toContain(`(a dark-skinned woman:1.25), (${who}:0.8), (dark brown skin:1.3)`);
      expect(merged).toContain(`(a dark-skinned woman:1.35), (${who}:0.5), (dark brown skin:1.3)`);
      const draft: Draft = { ...rest, profile: her, prefs: { ...NEW_PREFS, prompt } };
      const traits = (more: Partial<Profile["traits"]>, from = draft) => step(from, { traits: { ...from.profile.traits, ...more } });
      const olive = traits({ skin: "olive" }).prefs.prompt!;
      sound(olive);
      expect(olive).toContain("olive skin");
      expect(olive).not.toMatch(/dark-skinned|dark brown skin|dark skin/);
      expect(olive.includes(" on her face")).toBe(prompt.includes(" on her face")); // what a text never said isn't added to it
      const blue = traits({ eyes: "blue" }).prefs.prompt!;
      sound(blue);
      expect(blue).toContain("blue eyes");
      expect(blue).not.toMatch(/green (?:eyes|irises)/);
      const black = traits({ hair: "black", length: "bob" }).prefs.prompt!;
      sound(black);
      expect(black.match(/ hair\b/g)).toHaveLength(1);
      const blonde = traits({ hair: "blonde" }, traits({ length: "bob" })).prefs.prompt!;
      expect(blonde).not.toContain("red hair");
      const glasses = step(draft, { accessories: ["sunglasses"] }).prefs.prompt!;
      sound(glasses);
      expect(glasses).not.toContain("green eyes");
      for (const camera of ["full-body", "close-up", "half-body"]) {
        const shot = edit(draft, { prefs: { look: { ...draft.prefs.look, camera } } }).prefs.prompt!;
        sound(shot);
        expect(shot).not.toContain("professional portrait of");
      }
      const moved = step(step(step(draft, { nationalities: ["JP"], country: "JP", region: "", city: "Osaka" }), { age: 45 }), { traits: { ...her.traits, skin: "fair", eyes: "brown" } }).prefs.prompt!;
      sound(moved);
      expect(moved).toContain("a 45-year-old Japanese woman from Osaka, Japan");
      expect(moved).not.toMatch(/Portug|dark-skinned|dark brown skin|dark skin|green eyes/);
    });
    it.each([["olive", "a light olive-skinned woman", "light olive skin"], ["beige", "a medium-skinned woman", "medium beige skin"], ["deep", "a very dark-skinned woman", "deep ebony skin"]])("finds %s skin in the words of before", (skin, skinned, color) => {
      const draft = (weights: boolean): Draft => {
        const text = `A photorealistic professional portrait of (${skinned}:1.25), (${who}:0.8), (${color}:1.3), a red bicycle beside her.`;
        return { ...rest, profile: { ...her, traits: { ...her.traits, skin } } as Profile, prefs: { ...NEW_PREFS, prompt: weights ? text : plain(text) } };
      };
      for (const weights of [true, false]) {
        const fair = step(draft(weights), { traits: { ...her.traits, skin: "fair" } }).prefs.prompt!;
        sound(fair);
        expect(plain(fair)).toBe(`A photorealistic professional portrait of a very fair-skinned woman, ${who}, fair skin, a red bicycle beside her.`);
        expect(step(draft(weights), { age: 31 }).prefs.prompt).toContain(skinned); // nothing else touches them
      }
    });
    it("takes the floor out again when the camera comes closer, whatever its weight", () => {
      const shot = (draft: Draft, camera: string) => edit(draft, { prefs: { look: { ...draft.prefs.look, camera } } });
      const far = shot({ ...rest, profile: her, prefs: NEW_PREFS }, "full-body");
      const text = made(her, far.prefs).prompt.replace("realistic skin texture", "a red bicycle beside her");
      const before = text.replace("(legs, feet and shoes on the floor visible:1.2), space above her head and below her shoes", "legs and shoes on the floor visible").replace("wide shot:1.4)", "wide shot:1.35)");
      expect(before).toMatch(/wide shot:1\.35\).*, legs and shoes on the floor visible, /);
      for (const prompt of [text, plain(text), text.replace(/:1\.\d+\)/g, ":1.1)"), before, plain(before)]) for (const camera of ["professional", "close-up", "half-body"]) {
        const near = shot({ ...far, prefs: { ...far.prefs, prompt } }, camera).prefs.prompt!;
        sound(near);
        expect(near).not.toMatch(/shoes|floor|full-body|head to toe/);
      }
    });
    it("asks for her shoes when the camera goes back, and not twice", () => {
      for (const camera of ["professional", "close-up", "half-body"]) {
        const near: Draft = { ...rest, profile: her, prefs: { ...NEW_PREFS, look: { ...NEW_PREFS.look, camera } } };
        const text = made(her, near.prefs).prompt.replace("realistic skin texture", "a red bicycle beside her");
        for (const prompt of [text, plain(text), text.replace(/:1\.\d+\)/g, ":1.1)")]) {
          const far = edit({ ...near, prefs: { ...near.prefs, prompt } }, { prefs: { look: { ...near.prefs.look, camera: "full-body" } } }).prefs.prompt!;
          sound(far);
          for (const each of ["legs, feet and shoes on the floor visible", "space above her head and below her shoes"]) expect(far.split(each), far).toHaveLength(2);
        }
      }
    });
    it("takes old words about the floor out wherever they stand", () => {
      const look = { ...NEW_PREFS.look, camera: "full-body" };
      for (const floor of ["(legs and shoes on the floor visible:1.3), a red bicycle beside her.", "a red bicycle beside her, legs and shoes on the floor visible."]) {
        const prompt = `A photorealistic (full-body photograph, head to toe, wide shot:1.35) of (a dark-skinned woman:1.25), (${who}:0.8), ${floor}`;
        const near = edit({ ...rest, profile: her, prefs: { ...NEW_PREFS, look, prompt } }, { prefs: { look: { ...look, camera: "professional" } } }).prefs.prompt!;
        sound(near);
        expect(near).not.toMatch(/shoes|floor|full-body/);
      }
    });
    it("leaves sentences alone that only sound like a choice", () => {
      for (const own of ["a tired hatmaker", "a man in a red hat behind her"]) {
        const prefs = { ...NEW_PREFS, custom: "(red:1.3) hat", prompt: `A portrait of ${who}, ${own}, (red:1.1) hat.` };
        expect(change(prefs, [], { custom: "blue scarf" }, { profile: her, invented: true }).prompt).toContain(`, ${own}, `);
      }
      const olive = { ...her, traits: { ...her.traits, skin: "olive" } } as Profile;
      const prompt = `A sculptor of light olive skin tones, a portrait of (a light olive-skinned woman:1.25), (${who}:0.8), (light olive skin:1.3).`;
      const fair = step({ ...rest, profile: olive, prefs: { ...NEW_PREFS, prompt } }, { traits: { ...her.traits, skin: "fair" } }).prefs.prompt;
      expect(fair).toBe(`A sculptor of light olive skin tones, a portrait of (a very fair-skinned woman:1.3), (${who}:0.2), (fair skin:1.25).`);
    });
    it("doesn't bring back a nationality or a last sentence that the user took out", () => {
      for (const gone of [`${origin}, `, again]) {
        const prompt = now.replace(gone, "");
        expect(prompt).not.toBe(now);
        for (const next of [step({ ...rest, profile: her, prefs: { ...NEW_PREFS, prompt } }, { age: 45 }), step({ ...rest, profile: her, prefs: { ...NEW_PREFS, prompt } }, { traits: { ...her.traits, skin: "fair" } })]) {
          expect(next.prefs.prompt).not.toContain(gone === again ? "on her face" : "Portug");
          expect(next.prefs.prompt).toContain("a red bicycle beside her");
        }
      }
    });
    it("says everything once in a scene with a subject of its own, and brings nothing back there", () => {
      const scene = { subject: "a woman dancing in the rain" };
      const all = Object.keys(TRAITS.skin);
      for (const skin of all) {
        const profile = { ...her, traits: { ...her.traits, skin } } as Profile;
        const prefs = { ...NEW_PREFS, scene, look: { ...NEW_PREFS.look, camera: "auto" } };
        const text = made(profile, prefs).prompt.replace("realistic skin texture", "a red bicycle beside her");
        const [hers, from] = whoWords(profile, true);
        expect(text.startsWith(`a woman dancing in the rain, ${hers}, (`), text).toBe(true);
        expect(text.split(hers)).toHaveLength(2);
        const old = text.replace(new RegExp(`(\\([^()]* skin:[\\d.]+\\)), \\(${who}:0\\.2\\)`), `(${who}:0.5), $1`).replace(/, \([^()]* on her face[^()]*\)/, "");
        expect(old).toContain(`${hers}, (${who}:0.5), (`);
        for (const prompt of [text, old, plain(text), text.replace(`${from}, `, "")]) {
          const draft = { ...rest, profile, prefs: { ...prefs, prompt } };
          const origins = prompt.includes("Portug") ? 2 : 1;
          const far = edit(draft, { prefs: { look: { ...prefs.look, camera: "full-body" } } }).prefs.prompt!;
          expect(far.split("Portuguese woman"), far).toHaveLength(origins);
          expect(far.split(plain(hers))).toHaveLength(2);
          for (const next of all.filter((each) => each !== skin)) {
            const changed = step(draft, { traits: { ...profile.traits, skin: next } }).prefs.prompt!;
            expect(changed.split("Portuguese woman"), changed).toHaveLength(origins);
            expect(changed.split(skinnedWords({ ...profile, traits: { ...profile.traits, skin: next } })), changed).toHaveLength(2);
            expect(changed.match(/-skinned woman/g), changed).toHaveLength(1);
          }
        }
      }
    });
    it("gives hazel eyes the words for another skin, but not to a text without eyes", () => {
      const hazel = { ...her, traits: { ...her.traits, eyes: "hazel" } } as Profile;
      const text = made(hazel).prompt.replace("realistic skin texture", "a red bicycle beside her");
      const own = "(light hazel eyes, golden-brown irises with green:1.35)";
      expect(text).toContain(own);
      for (const prompt of [text, plain(text), text.replace(own, "(hazel eyes, greenish-brown irises:1.2)"), text.replace(`${own}, `, "")]) {
        const fair = step({ ...rest, profile: hazel, prefs: { ...NEW_PREFS, prompt } }, { traits: { ...hazel.traits, skin: "fair" } }).prefs.prompt!;
        sound(fair);
        expect(fair.match(/hazel/g) ?? []).toHaveLength(prompt.includes("hazel") ? 1 : 0);
        if (prompt.includes("hazel")) expect(fair).toContain("light hazel eyes, golden-brown irises");
        if (/:\d/.test(prompt)) expect(fair).not.toMatch(/with green|greenish/); // a text without weights keeps its own words for the same color
      }
    });
    it("finds amber eyes in the words of before", () => {
      const amber = { ...her, traits: { ...her.traits, eyes: "amber" } } as Profile;
      for (const eyes of ["(golden amber eyes, light honey-colored irises:1.3)", "golden amber eyes, light honey-colored irises"]) {
        const next = step({ ...rest, profile: amber, prefs: { ...NEW_PREFS, prompt: `A portrait of ${who}, ${eyes}, a red bicycle beside her.` } }, { traits: { ...amber.traits, eyes: "blue" } }).prefs.prompt!;
        expect(next).toContain("blue eyes");
        expect(next).not.toMatch(/amber|honey/);
      }
    });
    it("leaves a second woman in the user's own sentence as she is", () => {
      for (const [skin, other] of [["beige", "a medium-skinned woman"], ["olive", "a light olive-skinned woman"]]) {
        const profile = { ...her, traits: { ...her.traits, skin } } as Profile;
        const prompt = `A portrait of ${whoWords(profile, true).join(", ")}, next to ${other}, a red bicycle beside her.`;
        for (const next of [{ ...her, traits: { ...her.traits, skin: "fair" } } as Profile, null]) expect(change({ ...NEW_PREFS, prompt }, [], {}, { profile, next, invented: true }).prompt).toContain(`, next to ${other}, a red bicycle beside her`);
      }
    });
    it("gives a text to somebody nothing is known about, without the skin of the one before", () => {
      for (const [skin, skinned, color] of [["olive", "a light olive-skinned woman", "light olive skin"], ["beige", "a medium-skinned woman", "medium beige skin"], ["deep", "a very dark-skinned woman", "deep ebony skin"]]) {
        const profile = { ...her, traits: { ...her.traits, skin } } as Profile;
        const prompt = `A portrait of (${skinned}:1.25), (${who}:0.8), (${color}:1.3), a red bicycle beside her.`;
        const next = change({ ...NEW_PREFS, prompt }, [], {}, { profile, next: null, invented: true }).prompt!;
        expect(next.startsWith("A portrait of an adult woman, a red bicycle beside her"), next).toBe(true);
        expect(next).not.toMatch(/olive|beige|ebony|-skinned|Portug|:\d/);
      }
    });
    it("changes its weights with the color, but not the user's own", () => {
      const of = (weights: [number, number], skin = "light", skinned = "a fair-skinned woman") => step({ ...rest, profile: { ...her, traits: { ...her.traits, skin } } as Profile, prefs: { ...NEW_PREFS, prompt: `A portrait of (${skinned}:${weights[0]}), (${who}:${weights[1]}), a red bicycle beside her.` } }, { traits: { ...her.traits, skin: "deep" } }).prefs.prompt!;
      expect(of([1.25, 0.6])).toContain(`(a very dark-skinned woman:1.45), (${who}:0.2)`);
      expect(of([1.25, 0.2])).toContain(`(a very dark-skinned woman:1.45), (${who}:0.2)`);
      expect(of([1.25, 0.8])).toContain(`(a very dark-skinned woman:1.45), (${who}:0.2)`);
      expect(of([1.1, 0.9])).toContain(`(a very dark-skinned woman:1.1), (${who}:0.9)`);
    });
    it("keeps a weight of the user's own when something else changes", () => {
      const prompt = now.replace("(dark brown skin:1.3)", "(dark brown skin:1.5)");
      expect(step({ ...rest, profile: her, prefs: { ...NEW_PREFS, prompt } }, { age: 40 }).prefs.prompt).toContain("(dark brown skin:1.5)");
    });
  });
  it("counts a click on what chance had chosen already as a choice", () => {
    const draft = chosen("PT");
    const { hairstyle } = draft.profile.traits;
    const next = fill(draft, { profile: { traits: { ...draft.profile.traits } }, picked: "hairstyle" });
    expect(next.edited).toEqual(["hairstyle"]);
    for (let count = 0; count < 20; count++) expect(renew(next, HAIRDO).profile.traits.hairstyle).toBe(hairstyle);
  });
  it("changes the skin color in a text of the user's own", () => {
    const base = chosen("PT");
    const draft: Draft = { ...base, profile: { ...base.profile, traits: { ...base.profile.traits, skin: "dark-brown" } } };
    const text = made(draft.profile, draft.prefs).prompt.replace("realistic skin texture", "a red bicycle beside her");
    const next = fill({ ...draft, prefs: { ...draft.prefs, prompt: text } }, { profile: { traits: { ...draft.profile.traits, skin: "olive" } } });
    expect(next.prefs.prompt).toMatch(/olive skin.*a red bicycle beside her/);
    expect(next.prefs.prompt).not.toMatch(/dark-skinned|dark brown skin/);
  });
});
