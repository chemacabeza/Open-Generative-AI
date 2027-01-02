import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { NEW_PROFILE, randomAppearance, type Profile } from "@/lib/profile";
import { fit, fits, layOver, type Marks } from "@/lib/server/local/same";
import { ageWords, characterNegative, characterParts, faceOf } from "@/lib/wording";
import { AUTO_LOOK, configure, isCurrent, NEW_PREFS, type Look } from "@/lib/women";
import { parseCreateRequest } from "@/lib/server/validation";
import type { LocalModel } from "@/lib/models";

const id = "created-11111111-1111-4111-8111-111111111111";
const XL: LocalModel = { id: "xl", name: "RealVisXL_V5.0_fp16", path: "", family: "sdxl", variant: "standard", size: 1, sha256: null, source: null, available: true };
const FLUX: LocalModel = { ...XL, id: "flux", name: "flux1-dev", family: "flux", variant: "flux-dev" };
const her = (part: Partial<Profile>, traits: Partial<Profile["traits"]> = {}): Profile => ({ ...NEW_PROFILE, roll: 5, age: 22, height: 165, nationalities: ["ES"], ...part, traits: { ...NEW_PROFILE.traits, eyes: "amber", hair: "dark-brown", length: "long", hairstyle: "wavy", body: "slim", ...traits } });
const made = (profile: Profile, look: Partial<Look> = {}, model = XL) => configure({ id, loras: [], profile }, { ...NEW_PREFS, look: { ...AUTO_LOOK, ...look } }, [model])!;

describe("words for an invented character", () => {
  it("say every age in two directions, and never leave out that she is an adult", () => {
    for (let age = 18; age <= 90; age++) {
      const { look, avoid } = ageWords(age);
      expect(look).toMatch(age < 30 ? /young adult/ : age < 40 ? /thirties/ : age < 50 ? /forties/ : age < 60 ? /fifties/ : age < 70 ? /sixties/ : age < 80 ? /seventies/ : /eighties|nineties/);
      expect(avoid).not.toBe("");
      const { settings, prompt } = made(her({ age }));
      expect(prompt).toContain(`${age}-year-old`);
      expect(settings.negativePrompt).toContain("child, teenager, underage");
      expect(settings.face!.negative).toContain("child, teenager, underage");
    }
    expect(ageWords(22).avoid).toContain("wrinkles");
    expect(ageWords(78).look).toContain("wrinkles");
  });

  it("say hazel eyes for the skin they are in, and never for a nationality", () => {
    const words = (skin: string, nationality: string) => { const { prompt, settings } = made(her({ nationalities: [nationality], country: nationality, city: "" }, { skin, eyes: "hazel" })); return [/\(([^()]*hazel[^()]*):/.exec(prompt)![1], settings.negativePrompt!.split(", ").filter((each) => /eyes/.test(each)).join()]; };
    for (const nationality of ["NG", "JP", "SE"]) {
      for (const skin of ["porcelain", "fair", "light", "beige"]) expect(words(skin, nationality)).toEqual(["light hazel eyes, golden-brown irises", "blue eyes,(dark brown eyes:1.3),(green eyes:1.2)"]);
      for (const skin of ["olive", "tan", "brown", "dark-brown", "deep"]) expect(words(skin, nationality)).toEqual(["light hazel eyes, golden-brown irises with green", "blue eyes,(dark brown eyes:1.4),(green eyes:1.1)"]);
    }
  });

  it("stress what models miss, and avoid the color that comes instead", () => {
    const { prompt, settings } = made(her({}));
    expect(prompt).toContain("(light golden amber eyes, honey-yellow irises:1.35)");
    expect(settings.negativePrompt).toContain("(red eyes:1.2)");
    for (const text of [settings.negativePrompt, settings.face!.negative]) for (const each of ["(green eyes:1.3)", "(dark brown eyes:1.3)"]) expect(text!.split(", ")).toContain(each);
    expect(settings.negativePrompt.toLowerCase().match(/overweight/g)).toHaveLength(1);
    // FLUX would read the brackets as text.
    expect(made(her({}), {}, FLUX).prompt).not.toMatch(/[()]|:1\./);
    expect(made(her({}), {}, FLUX).settings.negativePrompt).not.toMatch(/[()]|:1\./);
    expect(made(her({}), {}, FLUX).settings.face).toBeUndefined();
  });

  it("leave out what contradicts something else, without touching her profile", () => {
    const profile = her({ personality: ["serious", "calm"], accessories: ["sunglasses"] }, { length: "pixie", hairstyle: "bun" });
    const before = JSON.stringify(profile);
    const own = characterParts(profile, { expression: "smiling", close: false, weighted: true });
    expect(own.hair).not.toContain("bun");
    expect(own.manner).toBe("calm demeanor");
    expect(own.eyes).toBe(""); // behind the glasses
    expect(characterNegative(profile, { expression: "smiling", close: false })).not.toContain("eyes");
    expect(JSON.stringify(profile)).toBe(before);
  });

  it("never hide her eyes by chance", () => {
    for (let count = 0; count < 300; count++) expect(randomAppearance(her({}), new Set()).accessories).not.toContain("sunglasses");
  });

  it("say nothing twice, and keep the camera away when her body should be seen", () => {
    const { prompt, settings } = made(her({}, { face: "oval" }), { camera: "half-body", style: "hyperrealistic", background: "blurred", clothing: "suit" });
    const parts = prompt.replace(/\.$/, "").split(", ");
    expect(new Set(parts).size).toBe(parts.length);
    expect(prompt).not.toMatch(/oval face|smooth firm skin/);
    expect(prompt.indexOf("tailored business suit")).toBeLessThan(prompt.indexOf("amber"));
    expect(settings.face!.prompt).toMatch(/oval face/);
    expect(settings.face!.prompt).toMatch(/smooth firm skin/);
    expect(settings.negativePrompt).toMatch(/close-up/);
  });

  it("keep one face for one character, until she is changed", () => {
    const [one, again, other] = [made(her({})), made(her({}), { clothing: "suit", location: "paris", expression: "happy" }), made(her({ age: 40 }))].map(({ settings }) => settings.face!);
    expect([one.seed, one.who]).toEqual([again.seed, again.who]);
    expect(one.who).not.toBe(other.who);
    expect(configure({ id, loras: [], profile: her({}) }, { ...NEW_PREFS, keep: false }, [XL])!.settings.face).toMatchObject({ seed: null, keep: false });
    expect(isCurrent({ profile: her({}), portrait: { job: "a", who: faceOf(her({})) } })).toBe(true);
    expect(isCurrent({ profile: her({}, { eyes: "blue" }), portrait: { job: "a", who: faceOf(her({})) } })).toBe(false);
    expect(faceOf(her({ height: 180, city: "Seville" }, { body: "curvy" }))).toBe(one.who);
  });

  it("arrive at the engine complete, or are refused", () => {
    const { settings, prompt } = made(her({}));
    const ask = (face: unknown) => parseCreateRequest({ requestId: "11111111-1111-4111-8111-111111111111", mode: "local", model: "xl", prompt, aspectRatio: "2:3", settings: { ...settings, face } }, () => ({ id: "xl", label: "x", mode: "local", ratios: ["2:3"], variant: "standard", family: "sdxl" })).input.settings!.face;
    expect(ask(settings.face)).toEqual(settings.face);
    expect(ask(null)).toBeUndefined();
    for (const wrong of [{ ...settings.face, prompt: "" }, { ...settings.face, seed: -1 }, { ...settings.face, negative: 3 }, "x"]) expect(() => ask(wrong)).toThrow(/malformed/);
  });
});

describe("the same face in another picture", () => {
  const marks: Marks = [[40, 40], [60, 40], [50, 50], [42, 62], [58, 62]];
  it("finds how one lies on the other", () => {
    const [a, b, c, d] = fit(marks, marks.map(([x, y]) => [-2 * y + 300, 2 * x + 10] as const)); // turned by a quarter, and twice as large
    expect([a, b, c, d].map((each) => Math.round(each * 1000) / 1000)).toEqual([0, 2, 300, 10]);
    expect(fits(marks, marks)).toBe(true);
    expect(fits(marks, marks.map(([x, y], at) => [at === 2 ? 57 : x, y] as const))).toBe(false); // looks to the side
  });

  it("changes nothing around the face, and takes over the light", async () => {
    const plain = (background: string) => sharp({ create: { width: 100, height: 120, channels: 3, background } }).png().toBuffer();
    const face = { left: 30, top: 20, width: 40, height: 56, marks };
    const made = await layOver(await plain("#804020"), face, await plain("#f0c0a0"), face);
    const raw = await sharp(made).raw().toBuffer();
    expect([...new Set(raw)].sort((a, b) => a - b)).toEqual([0x20, 0x40, 0x80]);
  });
});
