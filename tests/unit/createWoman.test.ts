import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { COUNTRIES, findCountry, flagOf, searchCountries } from "@/lib/countries";
import { canRenew, complete, edit, everything, example, fill, fillFrom, FORM_LOOKS, fromNationality, newDraft, PLACE, randomWoman, readDraft, ready, renew, written, type Draft } from "@/lib/draft";
import { fullName, namesFor } from "@/lib/people";
import type { LocalModel } from "@/lib/models";
import { NEW_PROFILE, originOf, profileParts, profileProblem, randomAppearance, readProfile, resolved, TRAIT_NAMES, TRAITS, whoIs, type Profile } from "@/lib/profile";
import { openDb, SCHEMA_VERSION, type Db } from "@/lib/server/db";
import { JobService } from "@/lib/server/jobService";
import { ImageStorage } from "@/lib/server/storage";
import { parseCreateRequest } from "@/lib/server/validation";
import { Women } from "@/lib/server/women/women";
import { AUTO_LOOK, change, configure, forWoman, introduce, NEW_PREFS, requestFor, type Extra, type Woman } from "@/lib/women";
import { filterWomen, NO_FILTER, readPage } from "@/lib/womenFilter";

const model = (name: string, more: Partial<LocalModel> = {}): LocalModel => ({ id: `id-${name}`, name, path: `/${name}`, family: "sdxl", variant: "standard", size: 1, sha256: null, source: null, available: true, ...more });
const MODELS = [model("animagine-xl"), model("sd_xl_base_1.0"), model("RealVisXL_V5.0_Lightning_fp16", { variant: "lightning" }), model("juggernautXL"), model("RealVisXL_V5.0_fp16")];
const about = (more: Partial<Profile>): Profile => ({ ...NEW_PROFILE, ...more });
const id = "created-11111111-1111-4111-8111-111111111111";
const made = (profile: Profile, prefs = NEW_PREFS, extras: Extra[] = []) => configure({ id, loras: [], profile }, prefs, MODELS, extras)!;

describe("countries", () => {
  it("are there once, with a flag, and are found by name, people, city and without accents", () => {
    expect(COUNTRIES.length).toBeGreaterThan(195);
    expect(new Set(COUNTRIES.map(({ code }) => code)).size).toBe(COUNTRIES.length);
    for (const { code, name, people, cities } of COUNTRIES) expect([flagOf(code) !== "", Boolean(name), Boolean(people), cities.length > 0 && cities.every(({ city }) => city)], code).toEqual([true, true, true, true]);
    expect(flagOf("ES")).toBe("🇪🇸");
    expect(flagOf("GB-SCT")).toBe("🏴󠁧󠁢󠁳󠁣󠁴󠁿");
    for (const [text, code] of [["spa", "ES"], ["Norwegian", "NO"], ["sao paulo", "BR"], ["medellin", "CO"], ["Holland", "NL"], ["tokyo", "JP"]]) expect(searchCountries(text)[0].code).toBe(code);
    expect(findCountry("the moon")).toBeUndefined();
  });
});

describe("a profile", () => {
  it("says who she is in the words of every example", () => {
    const say = (country: string, city: string) => whoIs(about({ nationalities: [country], country, city, age: 30 }));
    expect(say("ES", "Seville")).toBe("a 30-year-old Spanish woman from Seville, Spain");
    expect(say("DE", "Berlin")).toContain("German woman from Berlin, Germany");
    expect(say("NO", "Oslo")).toContain("Norwegian woman from Oslo, Norway");
    expect(say("BR", "São Paulo")).toContain("Brazilian woman from São Paulo, Brazil");
    expect(whoIs(null)).toBe("an adult woman");
    expect(whoIs(about({}))).toBe("an adult woman");
    expect(whoIs(about({ age: 18 }))).toBe("an 18-year-old adult woman");
    expect(whoIs(about({ age: 82, nationalities: ["ES", "DE"], country: "FR", city: "Lyon" }))).toBe("an 82-year-old Spanish and German woman from Lyon, France"); // each on its own
    expect(whoIs(about({ nationalities: ["ES"], city: "Seville", context: false }))).toBe("an adult woman");
    expect(originOf(about({ city: "Macondo", country: "My own land" }))).toBe("Macondo, My own land");
  });

  it("treats height as an approximate instruction", () => {
    const tall = (height: number) => profileParts(about({ height })).height;
    expect([150, 160, 168, 172, 185].map(tall)).toEqual(["petite stature, about 150 cm tall", "short stature, about 160 cm tall", "medium height, about 168 cm tall", "tall, about 172 cm tall", "very tall, about 185 cm tall"]);
  });

  it("is only for adults, and takes nothing that it doesn't know", () => {
    for (const age of [17, 0, -5, 91, 30.5, "30"]) expect(profileProblem({ age }), String(age)).toContain("adult");
    for (const age of [18, 90, null, undefined]) expect(profileProblem({ age })).toBeNull();
    expect(profileProblem({ height: 90 })).toContain("height");
    expect(profileProblem({ height: 215 })).toBeNull(); // typed, beyond the slider
    expect(readProfile({ age: 12, nationalities: ["ES", 5, "<lora:x:1>"], traits: { eyes: "purple", hair: "red" }, accessories: ["hat", "gun", "hat"], city: "  (New)   York " })).toMatchObject({ age: null, nationalities: ["ES", "lora:x:1"], traits: { eyes: "auto", hair: "red" }, accessories: ["hat"], city: "New York" });
    expect(readProfile("nonsense")).toEqual(NEW_PROFILE);
  });

  it("decides automatic looks by itself: always the same for her, and never by where she is from", () => {
    const at = (code: string, roll: number) => resolved(about({ nationalities: [code], country: code, roll }));
    for (let roll = 0; roll < 40; roll++) expect(at("NO", roll)).toEqual(at("NG", roll));
    expect(at("ES", 7)).toEqual(at("ES", 7));
    const skins = new Set(Array.from({ length: 300 }, (_, roll) => at("NO", roll * 7919).skin));
    expect(skins.size).toBe(Object.keys(TRAITS.skin).length); // every tone comes up
    expect(Object.values(resolved(about({ roll: null }))).every((each) => each === null)).toBe(true);
    const old = Array.from({ length: 200 }, (_, roll) => resolved(about({ roll: roll * 7919, age: 78 })).hair);
    expect(old.filter((hair) => hair === "gray" || hair === "white").length).toBeGreaterThan(100);
    for (let roll = 0; roll < 300; roll++) { const { length, hairstyle } = resolved(about({ roll: roll * 104729 })); if (length === "pixie") expect(["straight", "wavy", "curly", "coily"]).toContain(hairstyle); }
  });
});

describe("a draft", () => {
  const start = () => newDraft("11111111-1111-4111-8111-111111111111", 5);

  it("needs four choices, and gets a model, a prompt and every setting", () => {
    const { profile } = edit(start(), { profile: { nationalities: ["JP"], country: "JP", city: "Tokyo", region: "", age: 41, height: 160 } });
    const setup = made(profile);
    expect(setup).toMatchObject({ lora: null, model: { name: "RealVisXL_V5.0_fp16" }, ratio: "2:3", size: [832, 1216], settings: { steps: 30, guidance: 6.5, sampler: "euler_a", seed: null } });
    expect(setup.settings.loras).toBeUndefined();
    expect(setup.prompt).toMatch(/^A photorealistic professional portrait of \(an? [a-z -]+-skinned woman:1\.(?:25|3|35|45)\), \([a-z ]+ skin:1\.\d+\), \(a 41-year-old Japanese woman from Tokyo, Japan:0\.2\), short stature, about 160 cm tall, .*hair.*eyes.*\(face in her early forties.*, /);
    expect(setup.settings.negativePrompt).toContain("child, teenager");
    const { input } = parseCreateRequest({ requestId: randomUUID(), ...requestFor({ id }, NEW_PREFS, setup) }, () => ({ id: setup.model.id, label: "x", mode: "local", ratios: ["2:3"], variant: "standard", family: "sdxl" }));
    expect(input.woman?.id).toBe(id);
    expect(configure({ id, loras: [], profile }, NEW_PREFS, [])).toBeNull();
    expect(configure({ id: "lora-abc", loras: [], profile }, NEW_PREFS, MODELS)).toBeNull(); // only a created one works without
  });

  it("has the user's example, word for word", () => {
    const { name, profile, prefs } = example("11111111-1111-4111-8111-111111111111");
    const { prompt } = made(profile, prefs);
    expect(name).toBe("Lucía");
    for (const part of ["32-year-old Spanish woman from Seville, Andalusia, Spain", "tall, about 172 cm tall", "athletic", "green eyes", "long wavy dark brown hair", "elegant white summer dress", "Plaza de España in Seville", "golden hour", "professional full-frame", "natural smile"]) expect(prompt).toContain(part);
  });

  it("keeps the user's own text, and still takes every change into it", () => {
    let draft = example("11111111-1111-4111-8111-111111111111");
    const { automatic } = made(draft.profile, draft.prefs);
    draft = edit(draft, { prefs: { prompt: automatic.replace("realistic skin texture", "a red bicycle beside her") } });
    draft = edit(draft, { profile: { age: 45, city: "Cádiz", height: 160, traits: { ...draft.profile.traits, eyes: "blue", hair: "red" } } });
    draft = edit(draft, { prefs: { look: { ...draft.prefs.look, clothing: "suit", angle: "low" } } });
    const text = draft.prefs.prompt!;
    for (const part of ["a red bicycle beside her", "45-year-old Spanish woman from Cádiz", "short stature, about 160 cm tall", "blue eyes", "long wavy copper red hair", "tailored business suit", "low camera angle"]) expect(text).toContain(part);
    for (const part of ["32-year-old", "Seville, Andalusia", "green eyes", "dark brown", "white summer dress"]) expect(text).not.toContain(part);
    expect(text.match(/year-old/g)).toHaveLength(1);
    expect(edit(draft, { prefs: { prompt: null } }).prefs.prompt).toBeNull();
  });

  it("is made up at random, except for what is locked", () => {
    const before = edit({ ...start(), name: "Lucía", locks: ["name", "nationality", "country", "region", "city", "age", "height", "eyes", "clothing"] }, { profile: { nationalities: ["ES"], country: "ES", city: "Seville", age: 32, height: 172, traits: { ...NEW_PROFILE.traits, eyes: "green" } }, prefs: { look: { ...AUTO_LOOK, clothing: "suit" } } });
    for (let count = 0; count < 60; count++) {
      const after = randomWoman(before);
      expect(after).toMatchObject({ id: before.id, name: "Lucía", profile: { nationalities: ["ES"], country: "ES", city: "Seville", age: 32, height: 172, traits: { eyes: "green" } }, prefs: { look: { clothing: "suit" } } });
      const free = randomWoman(start());
      expect(profileProblem(free.profile)).toBeNull();
      expect(free.profile.age).toBeGreaterThanOrEqual(18);
      expect([free.name !== "", free.profile.nationalities.length, TRAIT_NAMES.every((trait) => free.profile.traits[trait] !== "auto")]).toEqual([true, 1, true]);
      expect(made(free.profile, free.prefs).prompt.length).toBeLessThan(2000);
    }
    const other = randomAppearance(before.profile, new Set(["eyes"]));
    expect(other).toMatchObject({ age: 32, city: "Seville", traits: { eyes: "green" } });
  });

  it("is completed without touching what was chosen, and says what was automatic", () => {
    const draft = edit(start(), { profile: { nationalities: ["IT"], traits: { ...NEW_PROFILE.traits, hair: "white" } } });
    const whole = complete(draft);
    expect(whole.name).not.toBe("");
    expect(whole.profile.traits.hair).toBe("white");
    expect(resolved(whole.profile)).toEqual(resolved(draft.profile));
    expect(readDraft(JSON.stringify(whole))).toEqual(whole);
    for (const broken of [null, "x", "{}", '{"id":"civitai-1"}']) expect(readDraft(broken)).toBeNull();
  });

  it("can take additional LoRAs with their strength and trigger words", () => {
    const smile: Extra = { sha256: "a".repeat(64), name: "Friendly smile", family: "sdxl", words: ["friendly smile"], strength: 1.5 };
    const old: Extra = { ...smile, sha256: "b".repeat(64), family: "sd1" };
    const setup = made(start().profile, { ...NEW_PREFS, extras: [{ sha256: smile.sha256, strength: 1.2 }, { sha256: old.sha256, strength: 1 }] }, [smile, old]);
    expect(setup.settings.loras).toEqual([{ sha256: smile.sha256, name: "Friendly smile", strength: 1.2, modelId: null, versionId: null, versionName: null }]);
    expect(setup.prompt).toContain("friendly smile");
    expect(setup.usable).toEqual([smile]);
  });

  it("gets the additional LoRAs that were seen to help by itself, unless the user decides", () => {
    const smile: Extra = { sha256: "a".repeat(64), name: "Friendly smile", family: "sdxl", words: ["friendly smile"], strength: 1.5 };
    const curls: Extra = { ...smile, sha256: "b".repeat(64), name: "Curly hair", words: ["curly hair"] };
    const all = [smile, curls];
    const names = (setup: ReturnType<typeof made>) => (setup.settings.loras ?? []).map(({ name, strength }) => `${name} ${strength}`);
    const straight = { ...start().profile, traits: { ...NEW_PROFILE.traits, hairstyle: "straight" } }, curly = { ...straight, traits: { ...straight.traits, hairstyle: "curly" } };
    const smiling = { ...NEW_PREFS, look: { ...AUTO_LOOK, expression: "natural-smile" } };
    expect(names(made(straight, NEW_PREFS, all))).toEqual([]);
    expect(names(made(straight, smiling, all))).toEqual(["Friendly smile 1.5"]);
    expect(names(made(curly, smiling, all))).toEqual(["Friendly smile 1.5", "Curly hair 1.5"]);
    expect(names(made(curly, { ...smiling, extras: [] }, all))).toEqual([]);
    expect(names(made(curly, smiling, []))).toEqual([]); // not on this computer
  });
});

describe("everything from a nationality", () => {
  const start = () => newDraft("11111111-1111-4111-8111-111111111111", 5);
  const chosen = (code: string) => fromNationality(fill(start(), { profile: { nationalities: [code] } }));
  const isReal = ({ country, region, city }: Profile) => COUNTRIES.find(({ code }) => code === country)?.cities.some((each) => each.city === city && each.region === region);

  it("fills in every field for every nationality, with a real place of that country", () => {
    for (const { code, cities } of COUNTRIES) {
      expect(cities.every(({ region }) => region), code).toBe(true);
      expect(namesFor(code), code).not.toBe(namesFor(null)); // its own names
      for (let count = 0; count < 12; count++) {
        const { name, profile, prefs } = chosen(code);
        expect(name.split(" ").length, name).toBeGreaterThan(1);
        expect(profile, code).toMatchObject({ nationalities: [code], country: code });
        expect(isReal(profile), `${profile.city}, ${profile.region}, ${code}`).toBe(true);
        expect(profileProblem(profile)).toBeNull();
        expect(profile.age! >= 18 && profile.age! <= 90 && profile.height! >= 140 && profile.height! <= 210).toBe(true);
        expect(TRAIT_NAMES.filter((trait) => profile.traits[trait] === "auto")).toEqual([]);
        expect([prefs.look.expression, prefs.look.style, prefs.look.clothing, prefs.look.lighting, prefs.look.camera, prefs.look.background]).not.toContain("auto");
      }
    }
  });

  it("makes different people, whose looks don't come from the nationality", () => {
    const all = Array.from({ length: 400 }, () => chosen("ES"));
    expect(new Set(all.map(({ name }) => name)).size).toBeGreaterThan(120);
    expect(new Set(all.map(({ profile }) => profile.city)).size).toBeGreaterThan(15);
    for (const trait of ["skin", "eyes", "body"] as const) expect(new Set(all.map(({ profile }) => profile.traits[trait])).size, trait).toBeGreaterThan(4);
    const ages = all.map(({ profile }) => profile.age!);
    expect([Math.min(...ages) < 25, Math.max(...ages) > 75]).toEqual([true, true]);
    // The same chances give the same looks anywhere.
    const chances = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const looks = (code: string, seed: number) => renew(fill(start(), { profile: { nationalities: [code] } }), FORM_LOOKS, { random: chances(seed) }).profile.traits;
    for (let seed = 1; seed < 60; seed++) expect(looks("SE", seed)).toEqual(looks("KE", seed));
    expect(fullName("JP", () => 0, ["Yui Tanaka"])).toBe("Yui Tanaka"); // no other chance here
    expect(fullName("KR", () => 0)).toBe("Kim Ji-woo"); // the family name first
  });

  it("keeps what is locked or was filled in by hand", () => {
    let draft = chosen("ES");
    draft = fill(draft, { name: "Lucía Fernández", profile: { age: 29 } });
    for (const eyes of ["blue", "green"]) draft = fill(draft, { profile: { traits: { ...draft.profile.traits, eyes } } }); // she may have green eyes already
    draft = { ...draft, locks: ["height", "city"] };
    const { height, city, region } = draft.profile;
    for (let count = 0; count < 60; count++) {
      for (const next of [fromNationality(draft), fillFrom(draft), everything(draft)]) {
        expect(next).toMatchObject({ name: "Lucía Fernández", profile: { age: 29, height, city, region, country: "ES", traits: { eyes: "green" } } });
        expect(isReal(next.profile)).toBe(true);
      }
      expect(renew(draft, FORM_LOOKS).profile).toMatchObject({ age: 29, height, city, traits: { eyes: "green" } });
    }
    // The button for just her age replaces what was typed, but not what is locked.
    expect(renew(draft, ["age"]).profile.age).not.toBe(29);
    const twice = { ...fill(draft, { profile: { country: "ES", region: "Andalusia", city: "Córdoba" } }), locks: ["city"], edited: [] }; // Argentina has one, too
    for (let count = 0; count < 300; count++) expect(everything(twice).profile).toMatchObject({ country: "ES", region: "Andalusia", city: "Córdoba" });
    expect(canRenew({ ...draft, locks: ["age"] }, ["age"])).toBe(false);
    expect(renew({ ...draft, locks: ["age"] }, ["age"]).profile.age).toBe(29);
    const typed = fill(draft, { profile: { country: "ES", region: "Andalusia", city: "Seville" } });
    expect(fillFrom({ ...typed, locks: [] })).toMatchObject({ name: "Lucía Fernández", profile: { city: "Seville" } });
    expect(readDraft(JSON.stringify(draft))).toEqual(draft);
  });

  it("keeps a place in one piece when a part of it is chosen", () => {
    let draft = fill(chosen("ES"), { profile: { country: "JP", region: "", city: "" } }); // from somewhere else than her nationality
    expect([draft.profile.country, isReal(draft.profile)]).toEqual(["JP", true]);
    draft = fill(draft, { profile: { region: "Hokkaido" } });
    expect(draft.profile.city).toBe("Sapporo");
    for (let count = 0; count < 20; count++) expect(renew(draft, PLACE).profile).toMatchObject({ country: "JP", region: "Hokkaido", city: "Sapporo" });
    draft = fill(draft, { profile: { city: "My village" } });
    expect(draft.profile).toMatchObject({ country: "JP", region: "Hokkaido", city: "My village" });
    expect(fromNationality(draft).profile).toMatchObject({ country: "JP", region: "Hokkaido", city: "My village" });
    expect(fill(draft, { profile: { city: "" } }).edited).not.toContain("city"); // empty is open again
    expect(fromNationality(fill(start(), { profile: { nationalities: ["Atlantean"] } })).name).toContain(" "); // words of one's own
  });

  const missing = ({ name, profile, prefs }: Draft) => [name, profile.country, profile.region, profile.city, profile.age, profile.height, ...profile.nationalities, prefs.look.expression, ...TRAIT_NAMES.map((trait) => profile.traits[trait])].filter((each) => !each || each === "auto");

  it("leaves nothing open when the form opens, also not in a draft from an earlier version", () => {
    for (const { code } of COUNTRIES) {
      // What stayed in the browser when only a nationality had been chosen.
      const old = readDraft(JSON.stringify({ ...start(), profile: { ...start().profile, nationalities: [code] }, edited: undefined }))!;
      const next = ready(old);
      expect(missing(next), code).toEqual([]);
      expect(next).toMatchObject({ id: old.id, locks: [], edited: [], profile: { nationalities: [code], country: code } });
      expect(isReal(next.profile), code).toBe(true);
      expect(ready(next)).toBe(next); // and then it stays
    }
    const first = ready(start());
    expect([missing(first), first.profile.nationalities]).toEqual([[], ["ES"]]);
    expect(new Set(Array.from({ length: 30 }, () => ready(start()).name)).size).toBeGreaterThan(5);
  });

  it("completes a draft that was begun without changing what is there", () => {
    const begun = { ...edit(start(), { name: "Greta", profile: { nationalities: ["DE"], city: "Munich", age: 61, traits: { ...NEW_PROFILE.traits, eyes: "green" } } }), locks: ["hair", "region"], edited: ["name", "city"] };
    const next = ready(begun);
    expect(missing(next)).toEqual([]);
    expect(next).toMatchObject({ name: "Greta", locks: ["hair", "region"], profile: { country: "DE", region: "Bavaria", city: "Munich", age: 61, height: 168, traits: { eyes: "green" } } });
    expect(next.profile.traits).toEqual(resolved(begun.profile)); // as the preview showed her
    expect(ready(edit(start(), { profile: { nationalities: ["DE"], city: "My village" } })).profile).toMatchObject({ country: "DE", city: "My village" });
    expect(ready(edit(start(), { profile: { nationalities: ["DE"], age: 61 } })).profile.age).toBe(61);
  });

  it("answers Automatic with a value, and shows a saved woman's looks without changing her", () => {
    let draft = chosen("AF");
    for (const trait of TRAIT_NAMES) {
      draft = fill(draft, { profile: { traits: { ...draft.profile.traits, [trait]: "auto" } } });
      expect([missing(draft), draft.edited]).toEqual([[], []]);
    }
    draft = fill({ ...draft, locks: ["expression"] }, { expression: "auto" });
    expect([missing(draft), draft.locks]).toEqual([[], ["expression"]]);
    const old = edit(start(), { name: "Ana", profile: { nationalities: ["ES"], country: "ES", region: "Andalusia", city: "Seville" } });
    expect(missing(written(old))).toEqual([]);
    expect(made(written(old).profile, written(old).prefs).prompt).toBe(made(old.profile, old.prefs).prompt);
  });

  it("keeps short hair short", () => {
    const looks = (length: string) => ({ ...start().profile, traits: { ...NEW_PROFILE.traits, length } });
    expect(made(looks("short")).settings.negativePrompt).toContain("long hair");
    expect(made(looks("long")).settings.negativePrompt).not.toContain("Long hair");
    expect(made(looks("short"), { ...NEW_PREFS, negative: "mine" }).settings.negativePrompt).toBe("mine"); // one's own words stay
  });

  it("says the same in the prompt as in the form", () => {
    const { profile, prefs } = chosen("IT");
    const { prompt } = made(profile, prefs);
    for (const part of [`${profile.age}-year-old`, "Italian woman from", profile.city, `${profile.height} cm`, ...(["skin", "eyes", "body"] as const).map((trait) => (TRAITS[trait] as Record<string, { text: string }>)[profile.traits[trait]].text)]) expect(prompt).toContain(part);
  });
});

describe("women who were there before", () => {
  const lora = { sha256: "c".repeat(64), name: "carmen", family: "sdxl" as const, origin: "published" as const, strength: 0.7, why: "", words: ["carmenword"] };
  it("keep exactly the prompt and settings they had, until something is written down", () => {
    const setup = configure({ id: "civitai-12", loras: [lora], profile: null }, NEW_PREFS, MODELS)!;
    expect(setup.prompt).toBe("carmenword, A photorealistic professional portrait of an adult woman, natural facial expression, realistic skin texture, beautifully detailed eyes, elegant casual clothing, natural proportions, soft cinematic lighting, professional 85mm portrait photography, shallow depth of field, realistic shadows, natural colors, sophisticated composition, highly detailed editorial photography.");
    expect(setup.settings.negativePrompt).not.toContain("child");
    expect(setup.settings.loras).toHaveLength(1);
    const profile = about({ age: 27, nationalities: ["ES"] });
    expect(configure({ id: "civitai-12", loras: [lora], profile }, NEW_PREFS, MODELS)!.prompt).toMatch(/^carmenword, A photorealistic professional portrait of a 27-year-old Spanish woman, natural facial expression, realistic/);
  });

  it("change places with a created one, without leaving her description behind", () => {
    const profile = about({ age: 60, nationalities: ["FR"], roll: 3, traits: { ...NEW_PROFILE.traits, hair: "gray" } });
    const mine = { ...NEW_PREFS, prompt: `${made(profile).automatic} With a blue door.` };
    const next = forWoman(change(mine, [], {}, { profile, next: null, invented: true }), [], lora.words);
    expect(next.prompt).toMatch(/^carmenword, A photorealistic professional portrait of an adult woman, /);
    expect(next.prompt).toContain("With a blue door");
    expect(next.prompt).not.toMatch(/French|gray|60/);
    expect(introduce({ ...NEW_PREFS, prompt: "A woman at a window" }, [], profile).prompt).toMatch(/^a 60-year-old French woman, .*A woman at a window$/);
  });
});

describe("filters", () => {
  const one = (name: string, more: Partial<Woman>) => ({ name, favorite: false, loras: [], profile: null, page: null, ...more }) as unknown as Woman;
  const women = [
    one("Lucía", { favorite: true, profile: about({ nationalities: ["ES"], country: "ES", city: "Seville", age: 32, height: 172, traits: { ...NEW_PROFILE.traits, hair: "dark-brown", eyes: "green", body: "athletic" } }) }),
    one("Greta", { profile: about({ nationalities: ["DE", "ES"], country: "DE", city: "Berlin", age: 58, height: 181 }) }),
    one("Alina", { page: readPage("26, from Moldova"), loras: [{ hair: "brown hair" }] as Woman["loras"] }),
    one("Anne", { page: readPage("25") }),
  ];
  const names = (more: Partial<typeof NO_FILTER>) => filterWomen(women, { ...NO_FILTER, ...more }).map(({ name }) => name);
  it("work one by one and together", () => {
    expect(names({})).toHaveLength(4);
    expect(names({ nationality: "ES" })).toEqual(["Lucía", "Greta"]);
    expect(names({ country: "MD" })).toEqual(["Alina"]);
    expect(names({ city: "seville" })).toEqual(["Lucía"]);
    expect(names({ age: [25, 35] })).toEqual(["Lucía", "Alina", "Anne"]);
    expect(names({ height: [170, 175] })).toEqual(["Lucía"]);
    expect([names({ hair: "dark-brown" }), names({ hair: "brown" }), names({ eyes: "green" }), names({ body: "athletic" })]).toEqual([["Lucía"], ["Alina"], ["Lucía"], ["Lucía"]]);
    expect([names({ lora: "with" }), names({ favorites: true }), names({ text: "lucia" }), names({ text: "berl" })]).toEqual([["Alina"], ["Lucía"], ["Lucía"], ["Greta"]]);
    expect(names({ nationality: "ES", age: [40, 90], lora: "without" })).toEqual(["Greta"]);
    expect(names({ nationality: "ES", eyes: "blue" })).toEqual([]);
  });
});

describe("created characters on the server", () => {
  let root: string, db: Db, jobs: JobService;
  const files = [{ sha256: "d".repeat(64), name: "lucia_own", family: "sdxl", words: ["luciaword"] }];
  const start = (models = MODELS) => new Women({ db, jobs, images: null, previews: { view: () => ({ matches: {}, models: [], covers: {}, kin: {} }), people: () => new Map() }, training: { trained: () => [], progress: () => null }, local: { loras: { list: () => files, checking: 0 }, registry: { list: () => models }, downloads: { view: () => [] } } } as never);
  let women: Women;
  const save = (more: object = {}) => women.saveProfile({ id, name: "Lucía", profile: { ...example("x").profile }, prefs: example("x").prefs, ...more });
  const picture = async () => {
    const { job, submission } = jobs.create(randomUUID(), { mode: "local", model: "m", prompt: "p", aspectRatio: "2:3", woman: { id, look: AUTO_LOOK } });
    await submission;
    await new Promise((resolve) => setTimeout(resolve, 520));
    await jobs.tick();
    return job.id;
  };
  beforeEach(async () => {
    root = mkdtempSync(path.join(tmpdir(), "azulejo created "));
    mkdirSync(path.join(root, "x"));
    writeFileSync(path.join(root, "x/keep"), "");
    db = openDb(root);
    const bytes = await sharp({ create: { width: 832, height: 1216, channels: 3, background: "#a86" } }).png().toBuffer();
    jobs = new JobService({ db, storage: new ImageStorage(root), providers: { local: { submit: async () => ({ providerJobId: randomUUID() }), check: async () => ({ state: "completed", load: async () => bytes }) } } });
    women = start();
  });
  afterEach(() => (db.close(), rmSync(root, { recursive: true, force: true })));

  it("are kept once, with their earlier pictures, and are still there after a restart", async () => {
    const shot = await picture(); // before she was saved
    expect(women.view().women).toEqual([]);
    expect(await save({ photo: shot })).toBe(id);
    await save({ name: "Lucía R." });
    db.close();
    db = openDb(root);
    jobs = new JobService({ db, storage: new ImageStorage(root), providers: {} });
    women = start();
    const [lucia, ...others] = women.view().women;
    expect(others).toEqual([]);
    expect(lucia).toMatchObject({ id, name: "Lucía R.", about: "32, Seville", problem: null, loras: [], images: 1, added: true, profile: { age: 32, height: 172, city: "Seville" }, prefs: { look: { clothing: "white-summer-dress" } } });
    expect(lucia.cover).toContain(`/api/women/photo?id=${id}`);
    expect(jobs.ofWoman(id, 5).total).toBe(1);
    const photo = women.photo(id)!;
    jobs.delete(shot); // her photograph is a copy
    expect(women.photo(id)).toEqual(photo);
    expect(await sharp(photo).metadata()).toMatchObject({ format: "webp", width: 640 });
  });

  it("refuse whoever isn't an adult, and anything without a name or with a false number", async () => {
    await expect(save({ profile: { age: 17 } })).rejects.toThrow("adult");
    await expect(save({ name: " " })).rejects.toThrow("name");
    await expect(save({ id: "created-1" })).rejects.toThrow("isn’t in the studio");
    expect(women.view().women).toEqual([]);
  });

  it("can be favorites, be removed and come back, and get or lose a LoRA", async () => {
    await save();
    women.favorite(id, true);
    women.look(id, AUTO_LOOK, true);
    women.remove(id);
    expect(women.view()).toMatchObject({ women: [], removed: [{ id, name: "Lucía" }] });
    await expect(save()).rejects.toThrow("removed");
    women.restore(id);
    expect(women.view()).toMatchObject({ removed: [], women: [{ favorite: true, looks: [AUTO_LOOK] }] });
    expect(() => women.link({ id, sha256: files[0].sha256, confirmed: false })).toThrow("adult");
    women.link({ id, sha256: files[0].sha256, confirmed: true });
    const [linked] = women.view().women;
    expect(linked).toMatchObject({ id, name: "Lucía", loras: [{ words: ["luciaword"] }] });
    expect(configure(linked, linked.prefs, MODELS)).toMatchObject({ prompt: expect.stringMatching(/^luciaword, /), settings: { loras: [{ sha256: files[0].sha256 }] } });
    women.unlink(id);
    expect(women.view().women[0].loras).toEqual([]);
    expect(start([]).view().women[0].problem).toContain("no model");
  });

  it("don't disturb a woman with a LoRA, whose profile can be written and emptied", async () => {
    const own = women.add({ sha256: files[0].sha256, name: "Vera", confirmed: true });
    await women.saveProfile({ id: own, name: "Vera", profile: { ...NEW_PROFILE, age: 40, roll: 9 } });
    expect(women.view().women[0]).toMatchObject({ id: own, name: "Vera", profile: { age: 40, roll: null }, loras: [{ sha256: files[0].sha256 }] });
    await women.saveProfile({ id: own, name: "Vera", profile: NEW_PROFILE });
    expect(women.view().women[0].profile).toBeNull();
  });

  it("come into a library of version 11 without changing anything in it", () => {
    db.prepare("INSERT INTO women (id, name, favorite, prefs, added_at) VALUES ('civitai-1', 'Sofia', 1, '{}', 5)").run();
    db.exec("ALTER TABLE jobs DROP COLUMN outcome; DROP TABLE women_covers; ALTER TABLE jobs DROP COLUMN regenerated; ALTER TABLE jobs DROP COLUMN saved_at; DROP TABLE women_photos; ALTER TABLE women DROP COLUMN profile; PRAGMA user_version = 11;");
    const before = db.prepare("SELECT * FROM women").all() as object[];
    db.close();
    db = openDb(root);
    expect(db.pragma("user_version", { simple: true })).toBe(SCHEMA_VERSION);
    expect(db.prepare("SELECT * FROM women").all()).toEqual(before.map((each) => ({ ...each, profile: null })));
    expect(db.pragma("integrity_check", { simple: true })).toBe("ok");
  });
});
