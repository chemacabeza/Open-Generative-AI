import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  buildMix, EMPTY_MIX, EXAMPLES, followed, freeze, kindByName, lookOf, mixFrom, mixOf, movePerson, named, newCharacter, randomMix, readMix, recommend, review, SCENE_CARDS, SCENES, suggested, surprise, thaw, withExtra, withLook, withoutPerson, withPerson, withSaved, slotOf, type MixContext, type MixState, type Tested,
} from "../../src/lib/mixer";
import { ACCESSORIES, clothesOf, FOCUS, LENSES, LIGHTS, LOOKS, OUTFITS, PHOTOGRAPHY, PLACES, POSES } from "../../src/lib/looks";
import { localModelInfo, type LocalModel } from "../../src/lib/models";
import { Combinations } from "../../src/lib/server/combinations";
import { openDb, type Db } from "../../src/lib/server/db";
import { bodyChange, bodyOf, cut, expected, headOf, inOrder, layout, maskOf, misplaced, putBack, shown, type Box } from "../../src/lib/server/local/people";
import { parseCreateRequest } from "../../src/lib/server/validation";
import type { WomanLora } from "../../src/lib/women";

const sha = (n: number) => String(n).padStart(64, "0");
const model: LocalModel = { id: "m1", name: "RealVisXL", path: "/m", size: 7e9, family: "sdxl", variant: "standard", available: true } as LocalModel;
const lora = (n: number, name: string, more: Partial<WomanLora> = {}): WomanLora => ({ sha256: sha(n), name, family: "sdxl", strength: 0.7, words: [`${name}word`], hair: null, why: "Tested.", ...more }) as WomanLora;
const woman = (n: number, name: string, loras = [lora(n, name.toLowerCase())]) => ({ id: `civitai-${n}`, name, loras, problem: null });
const context = (more: Partial<MixContext> = {}): MixContext => ({ women: [woman(1, "Fiona", [lora(1, "fiona", { hair: "long red hair" })]), woman(2, "Aaju", [lora(2, "aaju", { hair: "black hair" })]), woman(3, "Hana"), woman(4, "Hana 2")], extras: [{ sha256: sha(9), name: "Film", family: "sdxl", words: ["film style"], strength: 0.6 }, { sha256: sha(8), name: "Old", family: "sd1", words: [], strength: null }], models: [model], ...more });
const two = (more: Partial<MixState> = {}): MixState => ({ ...EMPTY_MIX, people: [newCharacter("civitai-1"), newCharacter("civitai-2")], ...more });
const built = (state: MixState, all = context()) => { const { built, problem } = buildMix(state, all); expect(problem).toBeNull(); return built!; };

describe("a mix", () => {
  it("offers sixteen scenes, and only examples that exist", () => {
    expect(Object.keys(SCENE_CARDS)).toHaveLength(16);
    for (const { scene } of EXAMPLES) expect(SCENES).toHaveProperty(scene);
  });

  it("gives each woman a pass with only her own words, and the scene none of them", () => {
    const { input, settings, ratio } = built(two({ scene: "business" }));
    expect(ratio).toBe("3:2");
    expect(input.prompt).toMatch(/two distinct adult women.*Fiona, long red hair, is on the left wearing an elegant light grey.*Aaju, black hair, is on the right wearing a sophisticated black/);
    expect(input.prompt).not.toMatch(/fionaword|aajuword/);
    const [fiona, aaju] = settings.people!;
    expect(fiona).toMatchObject({ lora: sha(1), name: "Fiona", extras: [] });
    expect(fiona.prompt).toMatch(/^fionaword,.*long red hair.*light grey/);
    expect(fiona.prompt + fiona.face).not.toMatch(/aaju|black hair/);
    expect(aaju.prompt + aaju.face).not.toMatch(/fiona|red hair/);
    expect(settings.loras!.map(({ strength }) => strength)).toEqual([0.7, 0.7]);
  });

  it("paints the face of one alone again, with her words in both", () => {
    const { settings, prompt, notes } = built({ ...EMPTY_MIX, people: [newCharacter("civitai-1")] });
    expect(prompt).toMatch(/fionaword/);
    expect(settings.people).toMatchObject([{ name: "Fiona", face: expect.stringMatching(/fionaword/) }]);
    expect(notes.join()).toMatch(/her face is painted a second time/);
    expect(built({ ...EMPTY_MIX, mode: "fast", people: [newCharacter("civitai-1")] }).settings.people).toBeUndefined();
  });

  it("puts everything in one prompt in Fast Mode, says what that means, and lowers automatic strengths only", () => {
    const fast = built(two({ mode: "fast" }));
    expect(fast.settings.people).toBeUndefined();
    expect(fast.prompt).toMatch(/fionaword.*aajuword/);
    expect(fast.notes.join()).toMatch(/can mix/);
    const strong = context({ women: [woman(1, "A", [lora(1, "a", { strength: 1 })]), woman(2, "B", [lora(2, "b", { strength: 1 })])] });
    expect(built(two({ mode: "fast" }), strong).people.map(({ strength }) => strength)).toEqual([0.75, 0.75]);
    const own = two({ mode: "fast" });
    own.people[0].strength = 1.2;
    expect(built(own, strong).people[0].strength).toBe(1.2);
    expect(built(two(), strong).people.map(({ strength }) => strength)).toEqual([1, 1]);
  });

  it("keeps clothes and additions with whom they were chosen for", () => {
    let mix = withExtra(two(), sha(9), "photography");
    mix.people[0].clothing = "flamenca";
    mix.people[1].clothing = "a green silk dress";
    mix = { ...mix, extras: [{ ...mix.extras[0], person: "civitai-2" }] };
    const { settings } = built(mix);
    expect(settings.people![0]).toMatchObject({ extras: [], prompt: expect.stringMatching(/flamenco/) });
    expect(settings.people![1]).toMatchObject({ extras: [sha(9)], prompt: expect.stringMatching(/film style.*green silk/) });
    expect(settings.people![0].prompt).not.toMatch(/film style|green silk/);
    expect(withoutPerson(mix, "civitai-2").extras).toEqual([]);
    expect(withPerson(mix, "civitai-3", 1).extras[0].person).toBe("civitai-3");
  });

  it("never has the same woman twice, nor more than eight LoRAs", () => {
    const mix = two();
    expect(withPerson(mix, "civitai-1")).toBe(mix);
    expect(readMix({ people: [newCharacter("civitai-1"), newCharacter("civitai-1")] }).people).toHaveLength(1);
    let full = mix;
    for (let n = 10; n < 30; n++) full = withExtra(full, sha(n), "other");
    expect(full.people.length + full.extras.length).toBe(8);
    expect(withPerson(full, "civitai-3")).toBe(full);
    expect(movePerson(mix, 0, 1).people.map(({ id }) => id)).toEqual(["civitai-2", "civitai-1"]);
  });

  it("explains what doesn't work together and what helps", () => {
    const why = (state: MixState, all = context()) => buildMix(state, all).problem;
    expect(why(EMPTY_MIX)).toMatch(/Select/);
    expect(why(withExtra(two(), sha(8), "other"))).toMatch(/Old is made for Stable Diffusion 1.5.*Remove it/);
    expect(why(withExtra(two(), sha(7), "other"))).toMatch(/isn’t on this computer/);
    expect(why(two(), context({ women: [woman(1, "Fiona")] }))).toMatch(/isn’t in Women Studio/);
    expect(why(two(), context({ women: [woman(1, "Fiona"), woman(2, "Old", [lora(2, "old", { family: "sd1" })])] }))).toMatch(/different kinds of models/);
    expect(why(two(), context({ models: [] }))).not.toBeNull();
  });

  it("never takes another model than the chosen one without saying so", () => {
    const more = context({ models: [model, { ...model, id: "m2", name: "ArtDiffusion" }, { ...model, id: "m3", name: "Lost", available: false }, { ...model, id: "m4", name: "Small", family: "sd1" }] });
    expect(built(two({ model: "m2" }), more).input.model).toBe("m2");
    for (const [id, said] of [["m3", /file of Lost is missing/], ["m4", /Small is a model for Stable Diffusion 1.5.*made for SDXL/], ["m9", /isn’t in your list anymore/]] as const) {
      const { built: none, problem, fix } = buildMix(two({ model: id, steps: 7 }), more);
      expect(none).toBeNull();
      expect(problem).toMatch(said);
      expect(fix!.state).toMatchObject({ model: null, steps: null });
      expect(buildMix(fix!.state, more).built).not.toBeNull();
    }
    const own = { prompt: "my own words", negative: "x" };
    expect(thaw(two({ model: "m9" }), own, more)).toMatchObject({ model: "m9", prompt: "my own words" });
    // Whoever is replaced in the meantime is replaced in the user's own text too.
    const text = `${built(two(), more).prompt} A red kite.`, was = two({ model: "m9", prompt: text });
    const next = followed(was, withPerson(was, "civitai-3", 0), more);
    expect(next.prompt).toMatch(/Hana.*A red kite/);
    expect(next.prompt).not.toMatch(/Fiona|red hair/);
  });

  it("sends how many scenes may be made, only for several people with passes of their own", () => {
    expect(built(two()).settings).not.toHaveProperty("tries");
    expect(built(two({ tries: 5 })).settings.tries).toBe(5);
    expect(built(two({ tries: 5, mode: "fast" })).settings).not.toHaveProperty("tries");
    expect(readMix({ tries: 99 }).tries).toBeNull();
    const request = (tries: unknown) => { const { input } = built(two()); return parseCreateRequest({ requestId: "11111111-1111-4111-8111-111111111111", ...input, settings: { ...input.settings, tries } }, () => localModelInfo(model)).input.settings!; };
    expect(request(1).tries).toBe(1);
    expect(request(undefined)).not.toHaveProperty("tries");
    for (const wrong of [0, 6, 1.5, "3"]) expect(() => request(wrong)).toThrow(/from 1 to 5/);
  });

  it("comes back exactly from what was saved, and from a picture", () => {
    const state = withExtra(two({ scene: "plaza", photo: "mono", improved: true }), sha(9), "photography");
    const whole = built(state);
    const frozen = freeze(state, whole, 42);
    expect(frozen).toMatchObject({ seed: 42, model: "m1", steps: 30, people: [{ lora: sha(1), strength: 0.7 }, { lora: sha(2) }], extras: [{ strength: 0.6 }] });
    const again = built(readMix(JSON.parse(JSON.stringify(frozen))));
    expect(again.prompt).toBe(whole.prompt);
    expect(again.settings).toMatchObject({ ...whole.settings, seed: 42, mixer: frozen });
    expect(mixOf({ settings: { ...whole.settings, seed: 5 }, prompt: "x", model: "m1", aspectRatio: "3:2" }, context().women, () => "other")).toEqual({ ...state, seed: 5 });
  });

  it("opens LoRAs from elsewhere: women in places, the rest as additions", () => {
    expect(mixFrom([{ sha256: sha(9), strength: 0.5 }, { sha256: sha(2), strength: 0.9 }], context().women, () => "photography")).toMatchObject({ people: [{ id: "civitai-2", lora: sha(2), strength: 0.9 }], extras: [{ sha256: sha(9), slot: "photography", strength: 0.5 }] });
    expect(mixOf({ settings: undefined, prompt: "", model: "", aspectRatio: "1:1" }, [], () => "other")).toBeNull();
  });

  it("asks when a name could be two women, and picks two different ones at random", () => {
    expect(named("Hana", context().women).map(({ name }) => name)).toEqual(["Hana", "Hana 2"]);
    for (const at of [0, 0.4, 0.99]) { const { people } = randomMix(context().women, () => at); expect(new Set(people.map(({ id }) => id)).size).toBe(2); }
    expect(randomMix([]).people).toEqual([]);
  });

  it.each([["retro_neon", "style"], ["SDXL_FILM_PHOTOGRAPHY_STYLE_V1", "photography"], ["pumpsheel", "clothing"], ["sd_xl_offset_example", "lighting"], ["xyz", "other"], ["soft_makeup", "makeup"], ["gothic architecture", "architecture"], ["add_detail", "details"], ["standing pose", "poses"]])("offers %s under %s", (name, kind) => expect(kindByName(name)).toBe(kind));

  it("ignores nonsense instead of failing", () => {
    for (const each of [null, 5, "x", [], { people: [{ id: "../x" }, 3], extras: [{ sha256: "short" }], scene: "constructor", steps: 1e9, seed: -1, lens: "9", tuning: { warmth: 99 }, direction: "x" }]) expect(readMix(each)).toEqual(EMPTY_MIX);
  });

  it("is checked again by the server", () => {
    const { input } = built(two());
    const send = (change: (settings: Record<string, unknown>) => void) => { const body = JSON.parse(JSON.stringify(input)); change(body.settings); return parseCreateRequest({ requestId: "11111111-1111-4111-8111-000000000001", ...body }, () => ({ ...model, mode: "local", ratios: ["3:2", "2:3"] }) as never); };
    expect(send(() => undefined).input.settings!.people).toEqual(input.settings!.people);
    for (const wrong of [
      (settings: Record<string, unknown>) => void (settings.people = []),
      (settings: Record<string, unknown>) => void ((settings.people as { lora: string }[])[0].lora = sha(77)),
      (settings: Record<string, unknown>) => void ((settings.people as { lora: string }[])[0].lora = sha(2)),
      (settings: Record<string, unknown>) => void ((settings.people as { extras: string[] }[])[0].extras = [sha(66)]),
    ]) expect(() => send(wrong)).toThrow();
  });
});

describe("what is chosen by its picture", () => {
  const one = (more: Partial<MixState> = {}): MixState => ({ ...EMPTY_MIX, people: [newCharacter("civitai-1")], ...more });
  const requests = (state: MixState) => { const { input, settings } = built(state); return [input.prompt, settings.people?.map(({ prompt }) => prompt).join() ?? "", settings.negativePrompt] as const; };

  it("has a picture for everything in the galleries", () => {
    for (const [folder, all] of Object.entries({ outfit: OUTFITS, photo: PHOTOGRAPHY, place: PLACES, light: LIGHTS, look: LOOKS, scene: SCENE_CARDS, pose: POSES, accessory: ACCESSORIES })) for (const id of Object.keys(all)) expect(existsSync(path.join("public/mixer", `${folder}-${id}.webp`)), `${folder}-${id}`).toBe(true);
  });

  it("reaches the request, for every single choice in every gallery", () => {
    const say = (state: MixState) => requests(state).join(" ").toLowerCase();
    for (const [id, { place, details }] of Object.entries(PLACES)) { const text = say(one({ background: id })); expect(text, id).toContain((place ?? details).toLowerCase()); expect(text, id).toContain(details.toLowerCase()); }
    for (const [id, { text }] of Object.entries(LIGHTS)) { const [scene, own] = requests(one({ lighting: id })); for (const part of [scene, own]) expect(part.toLowerCase(), id).toContain(text.toLowerCase()); }
    for (const [id, { lead }] of Object.entries(PHOTOGRAPHY)) expect(requests(one({ photo: id }))[0], id).toContain(lead);
    for (const id of Object.keys(OUTFITS)) { const state = one(); state.people[0].clothing = id; const [scene, own] = requests(state); for (const part of [scene, own]) expect(part, id).toContain(clothesOf(id)); }
    for (const [id, { text }] of Object.entries(POSES)) { const state = one(); state.people[0].pose = id; for (const part of requests(state).slice(0, 2)) expect(part, id).toContain(text); }
    for (const [id, { text }] of Object.entries(ACCESSORIES)) { const state = one(); state.people[0].accessory = id; for (const part of requests(state).slice(0, 2)) expect(part, id).toContain(text); }
    for (const [id, { text }] of Object.entries(LENSES)) expect(requests(one({ lens: id }))[0], id).toContain(text);
    for (const [id, { text }] of Object.entries(FOCUS)) expect(requests(one({ focus: [id] }))[0], id).toContain(text);
  });

  it("dresses each woman in her own clothes, color and fabric", () => {
    const mix = two();
    Object.assign(mix.people[0], { clothing: "black-evening", color: "purple", fabric: "velvet" });
    Object.assign(mix.people[1], { clothing: "a coat of my own" });
    const { settings, prompt } = built(mix);
    expect(prompt).toMatch(/Fiona.*wearing an elegant long purple velvet evening dress.*Aaju.*wearing a coat of my own/);
    expect(settings.people![0].prompt).toMatch(/purple velvet/);
    expect(settings.people![1].prompt).not.toMatch(/purple|velvet/);
  });

  it("fills in clothes, light, style and lens that suit the place and the number of people", () => {
    expect(built(two({ background: "office" }))).toMatchObject({ photo: { label: "Professional headshot" }, lens: "50", light: LIGHTS.window.text, people: [{ clothing: expect.stringMatching(/suit/) }, { clothing: expect.stringMatching(/suit/) }] });
    expect(built(one({ background: "restaurant" }))).toMatchObject({ light: "warm candlelight", lens: "85", people: [{ clothing: expect.stringMatching(/evening dress/) }] });
    expect(built(one({ background: "restaurant", lighting: "neon", lens: "24" }))).toMatchObject({ light: LIGHTS.neon.text, lens: "24" });
    expect(built({ ...two({ background: "plaza" }), people: ["civitai-1", "civitai-2", "civitai-3"].map(newCharacter) }).lens).toBe("35");
  });

  it("turns the light controls into words, and into what to avoid", () => {
    const [scene, own, negative] = requests(one({ lighting: "golden-hour", tuning: { brightness: -1, contrast: 0, warmth: 2, shadows: 2, backdrop: 0 }, direction: "left" }));
    for (const part of [scene, own]) { expect(part).toMatch(/dark exposure.*\(warm golden color temperature:1\.3\).*light coming from the left/); expect(part).not.toMatch(/soft shadows/); }
    expect(negative).toMatch(/bright exposure.*cold blue tones.*flat shadowless light/);
  });

  it("says nothing twice", () => {
    for (const look of Object.keys(LOOKS)) for (const state of [one(), two()]) {
      const phrases = built(withLook(state, look)).prompt.toLowerCase().split(/[,.]\s*/).filter((each) => each.length > 3);
      expect(phrases.filter((each, at) => phrases.indexOf(each) !== at), look).toEqual([]);
    }
  });

  it("has all the presets, which use what is in the galleries, also for whoever comes later", () => {
    expect(Object.keys(LOOKS)).toHaveLength(24);
    for (const [id, look] of Object.entries(LOOKS)) {
      for (const [all, key] of [[PLACES, look.background], [LIGHTS, look.lighting], [PHOTOGRAPHY, look.photo], [LENSES, look.lens], ...look.outfits.flatMap(({ clothing, pose, accessory }) => [[OUTFITS, clothing] as const, ...(pose ? [[POSES, pose] as const] : []), ...(accessory ? [[ACCESSORIES, accessory] as const] : [])])] as const) expect(Object.keys(all), id).toContain(key);
      expect(lookOf(withLook(two(), id))).toBe(id);
    }
    const mix = withPerson(withPerson(withLook(EMPTY_MIX, "seville-golden-hour"), "civitai-1"), "civitai-2");
    expect(mix.people.map(({ clothing }) => clothing)).toEqual(["red-evening", "white-elegant"]);
  });

  it("surprises with things that suit each other, and keeps the people", () => {
    let seed = 1;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let n = 0; n < 200; n++) {
      const mix = surprise(two(), random), { mood } = PLACES[mix.background];
      expect(mix.people.map(({ id }) => id)).toEqual(["civitai-1", "civitai-2"]);
      for (const { clothing } of mix.people) expect(OUTFITS[clothing].moods).toContain(mood);
      expect(buildMix(mix, context()).problem).toBeNull();
      expect(LIGHTS).toHaveProperty(mix.lighting);
    }
    for (const all of Object.values(suggested(two({ background: "plaza" })))) expect(all.length).toBeGreaterThan(0);
  });
});

describe("a pose, an accessory and how strongly", () => {
  it("gives each woman her own, and shows in the face pass only what is worn there", () => {
    const mix = two();
    Object.assign(mix.people[0], { pose: "sitting", accessory: "handbag" });
    Object.assign(mix.people[1], { pose: "arms-crossed", accessory: "glasses" });
    const { prompt, settings: { people } } = built(mix);
    expect(prompt).toMatch(/adult women side by side.*Fiona.*with a leather handbag, sitting.*Aaju.*with elegant thin-framed eyeglasses, standing with her arms crossed/);
    expect(people![0].prompt).toMatch(/handbag:1\.2\), sitting/);
    expect(people![0].prompt).not.toMatch(/glasses|crossed/);
    expect(people![0].face).not.toMatch(/handbag/);
    expect(people![1].face).toMatch(/eyeglasses/);
  });

  it("doesn't let the scene contradict the pose", () => {
    const { prompt } = built({ ...EMPTY_MIX, scene: "restaurant", people: [{ ...newCharacter("civitai-1"), pose: "walking" }] });
    expect(prompt).toMatch(/is walking towards the camera wearing/);
    expect(prompt).not.toMatch(/sitting at a table/);
    const away = built({ ...EMPTY_MIX, people: [{ ...newCharacter("civitai-1"), pose: "away" }] }).settings.people![0];
    expect(away.prompt).not.toMatch(/looking at the camera/);
  });

  it("weighs the words of a box, and leaves everything else as it was", () => {
    const plain = built(two({ lighting: "neon" })), strong = built(two({ lighting: "neon", emphasis: { ...EMPTY_MIX.emphasis, lighting: 1.4, clothing: 0.5 } }));
    expect(strong.prompt).toContain(`(${LIGHTS.neon.text}:1.4)`);
    expect(strong.settings.people![0].prompt).toMatch(/\(wearing .*:0\.65\)/);
    expect(plain.prompt).not.toMatch(/:1\)/);
    expect(plain.settings.people![0].prompt).toMatch(/\(wearing .*:1\.3\)/);
  });

  it("reads mixes from before there were poses and accessories, and refuses nonsense", () => {
    const { people, emphasis } = readMix({ people: [{ id: "civitai-1", pose: "sitting" }], emphasis: { lighting: 9, clothing: 1.2 } });
    expect(people[0]).toMatchObject({ pose: "sitting", accessory: "auto" });
    expect(emphasis).toEqual({ ...EMPTY_MIX.emphasis, clothing: 1.2 });
    expect([slotOf("accessories"), slotOf("poses"), slotOf("hair")]).toEqual(["accessories", "pose", "other"]);
  });

  it("asks for a picture without color only for black and white", () => {
    expect(built(two({ photo: "mono" })).settings.mono).toBe(true);
    expect(built(two({ photo: "cinematic" })).settings).not.toHaveProperty("mono");
  });
});

describe("advice", () => {
  const extra = (n: number, more: object = {}) => ({ sha256: sha(n), slot: "other" as const, strength: null, person: null, ...more });
  const files = (...names: string[]) => names.map((name, at) => ({ sha256: sha(20 + at), name, family: "sdxl" as const, words: [], strength: 0.8 }));
  const ids = (state: MixState, all = context()) => review(state, built(state, all), all).map(({ id }) => id);

  it("has nothing against any of the presets, alone or in two", () => {
    for (const id of Object.keys(LOOKS)) {
      expect(ids(withLook({ ...EMPTY_MIX, people: [newCharacter("civitai-1")] }, id)), id).toEqual([]);
      if (id !== "golden-hour" && id !== "cinematic") expect(ids(withLook(two(), id)), id).toEqual([]);
    }
  });

  it("explains what goes wrong, and its button solves it", () => {
    const all = context({ extras: files("Film photo", "Analog camera", "Red dress", "Blue outfit", "Detail") });
    const cases: [string, MixState][] = [
      ["styles", two({ extras: [extra(20, { slot: "photography" }), extra(21, { slot: "photography", person: "civitai-1" })] })],
      ["clothes", two({ extras: [extra(22, { slot: "clothing" }), extra(23, { slot: "clothing", person: "civitai-1" })] })],
      [`strong-${sha(24)}`, two({ extras: [extra(24, { strength: 1.4 })] })],
      ["heavy", two({ extras: [20, 22, 24].map((n) => extra(n, { strength: 1.2 })) })],
      ["night-sun", two({ photo: "night", lighting: "bright-summer" })],
      ["studio-sun", two({ background: "studio", lighting: "sunset" })],
      ["away", (() => { const mix = two(); mix.people[1].pose = "shoulder"; return mix; })()],
      ["same-clothes", (() => { const mix = two(); mix.people.forEach((each) => (each.clothing = "silk")); return mix; })()],
    ];
    for (const [id, state] of cases) {
      const found = review(state, built(state, all), all).find((each) => each.id === id);
      expect(found, id).toBeDefined();
      expect(found!.text).not.toMatch(/sdxl|checkpoint|safetensors|cfg/i);
      expect(ids(found!.fix!.state, all), id).not.toContain(id);
    }
  });

  it("offers a way out when a mix can't be made", () => {
    const wrong = buildMix(two({ extras: [extra(8)] }), context());
    expect(wrong.problem).toMatch(/Old is made for/);
    expect(buildMix(wrong.fix!.state, context()).problem).toBeNull();
    const gone = buildMix({ ...two(), people: [newCharacter("civitai-1"), newCharacter("civitai-77")] }, context());
    expect(buildMix(gone.fix!.state, context()).problem).toBeNull();
  });

  it("recommends for what is still open, with LoRAs that were tested here, and keeps what was chosen", () => {
    const tested: Tested[] = [{ sha256: sha(9), strength: 0.6, effect: "", suits: "always" }, { sha256: sha(8), strength: 1, effect: "", suits: "always" }, { sha256: sha(7), strength: 1, effect: "", suits: "always" }];
    const mix = two({ lighting: "neon" });
    mix.people[0].clothing = "leather";
    const { state, why } = recommend(mix, context(), tested);
    expect(state).toMatchObject({ lighting: "neon", people: [{ clothing: "leather" }, { clothing: expect.not.stringMatching(/^(auto|leather)$/) }] });
    for (const each of [state.photo, state.background]) expect(each).not.toBe("auto");
    expect(state.extras.map(({ sha256 }) => sha256)).toEqual([sha(9)]); // the others are for another kind of model, or not here
    expect(why.join()).toMatch(/Film at 0\.60, which was tested here/);
    expect(ids(state)).toEqual([]);
    expect(recommend(state, context(), tested)).toEqual({ state, why: [] });
  });

  it("puts a saved look on whoever is there now", () => {
    const saved = withLook({ ...two(), people: [newCharacter("civitai-3")], seed: 5, extras: [extra(9), extra(8, { person: "civitai-3" })] }, "business");
    const next = withSaved(two({ prompt: "old" }), saved);
    expect(next).toMatchObject({ background: "studio", photo: "headshot", prompt: null, seed: null, people: [{ id: "civitai-1", clothing: "grey-suit", pose: "arms-crossed" }, { id: "civitai-2", clothing: "auto" }], extras: [{ sha256: sha(9) }] });
    expect(next.extras).toHaveLength(1);
  });
});

describe("the user's own prompt", () => {
  const all = context();
  const edited = (state: MixState, change: (text: string) => string): MixState => ({ ...state, prompt: change(built(state).automatic) });
  const plaza = two({ background: "plaza" });

  it("is written by the choices, as long as nobody changed it", () => {
    for (const next of [{ ...plaza, background: "rome" }, { ...plaza, lighting: "moon" }, { ...plaza, photo: "mono" }, withLook(plaza, "paris-fashion"), movePerson(plaza, 0, 1), withPerson(plaza, "civitai-3"), withoutPerson(plaza, "civitai-2")]) expect(followed(edited(plaza, (text) => text), { ...next, prompt: built(plaza).automatic }, all).prompt).toBeNull();
  });

  it("keeps what was written when something else is chosen", () => {
    const mine = edited(plaza, (text) => `${text} A white dove flies above them.`.replace("Fiona,", "Fiona, laughing out loud,"));
    let next = followed(mine, { ...mine, lighting: "moon" }, all);
    expect(next.prompt).toMatch(/laughing out loud.*cool moonlight at night.*A white dove flies above them\./);
    expect(next.prompt).not.toMatch(/golden hour/);
    next = followed(next, { ...next, people: next.people.with(0, { ...next.people[0], clothing: "leather" }) }, all);
    expect(next.prompt).toMatch(/laughing out loud.*Fiona|Fiona, laughing out loud.*wearing a fitted black leather jacket/);
    expect(next.prompt).toMatch(/A white dove/);
    next = followed(next, withPerson(next, "civitai-3"), all);
    expect(next.prompt).toMatch(/three distinct adult women.*A white dove.*Hana/);
    expect(followed(next, { ...next, tuning: { ...next.tuning, contrast: 2 } }, all).prompt).toMatch(/A white dove.*\(strong contrast:1\.3\)\.$/);
  });

  it("isn't touched where none of the pieces are left", () => {
    const mine = { ...plaza, prompt: "only my words" };
    expect(followed(mine, { ...mine, lighting: "moon" }, all).prompt).toBe("only my words");
    expect(followed(mine, { ...mine, prompt: null }, all).prompt).toBeNull();
  });

  it("comes back with a saved look, also when the studio would write it differently today", () => {
    const whole = built(plaza), stored = { prompt: whole.prompt, negative: whole.settings.negativePrompt };
    expect(thaw(freeze(plaza, whole), stored, all)).toMatchObject({ prompt: null, negative: null });
    expect(thaw(freeze(plaza, whole), { ...stored, prompt: "as it was then" }, all)).toMatchObject({ prompt: "as it was then", negative: null });
  });
});

describe("passes for each person", () => {
  const size = [1216, 832] as const;
  const faces: Box[] = [{ left: 300, top: 200, width: 110, height: 140 }, { left: 800, top: 190, width: 110, height: 140 }];

  it("sorts faces from left to right, ignores small ones behind, and refuses another person", () => {
    expect(inOrder([faces[1], faces[0]], 2)).toEqual(faces);
    expect(inOrder([...faces, { left: 5, top: 5, width: 20, height: 25 }], 2)).toEqual(faces);
    expect(inOrder([...faces, { left: 550, top: 190, width: 100, height: 130 }], 2)).toBeNull();
    expect(inOrder([faces[0]], 2)).toBeNull();
    // Measured in three scenes of a street: a passer-by behind them, four women, and two with somebody far away.
    const heights = (...all: number[]) => all.map((height, at) => ({ left: at * 200, top: 100, width: height * 0.75, height }));
    expect(inOrder(heights(126, 72, 121, 107, 46), 3)?.map(({ height }) => height)).toEqual([126, 121, 107]);
    expect(inOrder(heights(123, 118, 115, 101), 3)).toBeNull();
    expect(inOrder(heights(124, 109, 34), 3)).toBeNull();
    expect(inOrder(heights(200, 86), 2)).toHaveLength(2); // friends at different distances
  });

  it("knows who is shown when there are too many or too few", () => {
    const face = (left: number, height: number) => ({ left, top: 100, width: 80, height });
    expect(shown([face(900, 100), face(0, 90), face(600, 120), face(300, 110)], 3)).toEqual({ all: [face(0, 90), face(300, 110), face(600, 120), face(900, 100)], spots: [1, 2, 3] });
    expect(shown([face(300, 110)], 3)).toEqual({ all: [face(300, 110)], spots: [0] });
    expect(shown([], 2)).toEqual({ all: [], spots: [] });
  });

  it("notices a woman who lost her place", () => {
    const part = { left: 100, top: 0, width: 416, height: 608 }, face = { left: 250, top: 100, width: 60, height: 80 };
    const there = { left: 300, top: 200, width: 120, height: 160 }; // twice as large in the size that the model paints
    const off = (...faces: Box[]) => misplaced(faces, face, part, [832, 1216]);
    expect(off(there)).toBeCloseTo(0);
    expect(off({ ...there, left: 330, height: 170 })).toBeLessThan(1);
    expect(off({ left: 200, top: 120, width: 240, height: 320 })).toBeGreaterThan(1);
    expect(off({ ...there, left: 600 })).toBeGreaterThan(1);
    expect(off({ ...there, left: 700 }, there)).toBeCloseTo(0); // a neighbor at the edge doesn't matter
    expect(off()).toBe(Infinity);
  });

  it("puts the colors of the scene behind the layout", async () => {
    const red = await sharp({ create: { width: 1344, height: 768, channels: 3, background: "#a02020" } }).png().toBuffer();
    const { data, info } = await sharp(await layout(3, [1344, 768], [], red)).raw().toBuffer({ resolveWithObject: true });
    expect([info.width, info.height, info.channels]).toEqual([1344, 768, 3]);
    expect([...data.subarray(0, 3)]).toEqual([160, 32, 32]);
    // Nothing is left of whoever was there: a green woman between the places of the three.
    const face = { left: 400, top: 100, width: 80, height: 100 };
    const woman = await sharp({ create: { width: 200, height: 668, channels: 3, background: "#20c020" } }).png().toBuffer();
    const scene = await sharp(red).composite([{ input: woman, left: 340, top: 100 }]).png().toBuffer();
    const behind = await sharp(await layout(3, [1344, 768], [face], scene)).raw().toBuffer();
    for (let at = 0; at < behind.length; at += 3) if (behind[at + 1] > behind[at] + 20) throw new Error(`green at ${(at / 3) % 1344}`);
  });

  it("draws everybody inside the picture, as far away as before", async () => {
    const skin = async (count: number, [width, height]: readonly [number, number], seen?: Box[]) => {
      const { data, info } = await sharp(await layout(count, [width, height], seen)).raw().toBuffer({ resolveWithObject: true });
      expect([info.width, info.height, info.channels]).toEqual([width, height, 3]);
      const rows = Array.from({ length: height }, (_, y) => {
        let runs = 0, on = false;
        for (let x = 0; x < width; x++) { const at = (y * width + x) * 3, is = data[at] > 195 && data[at] - data[at + 2] > 40; if (is && !on) runs++; on = is; }
        return runs;
      });
      return { people: Math.max(...rows), tall: rows.filter((runs) => runs > 0).length };
    };
    for (const count of [2, 3, 4]) for (const shape of [[1344, 768], [1216, 832], [832, 1216], [1024, 1024]] as const) expect((await skin(count, shape)).people).toBe(count);
    const near = await skin(3, [1344, 768], [{ left: 0, top: 0, width: 90, height: 125 }]), far = await skin(3, [1344, 768], [{ left: 0, top: 0, width: 45, height: 62 }]);
    expect(far.tall).toBeLessThan(near.tall * 0.65);
    expect(expected(3, size).map(({ left }) => left)).toEqual(expected(3, size).map(({ left }) => left).sort((a, b) => a - b));
  });

  it("changes a woman who is far away less", () => {
    expect(bodyChange(faces[0], size)).toBeCloseTo(0.9);
    expect(bodyChange({ ...faces[0], width: 60, height: 80 }, size)).toBeCloseTo(0.8);
  });

  it("stays inside the picture, in the shape that the model needs", () => {
    for (const at of [0, 1]) for (const [of, target] of [[bodyOf, [832, 1216]], [headOf, [1024, 1024]]] as const) {
      const part = of(faces, at, size, target);
      expect(part.left).toBeGreaterThanOrEqual(0);
      expect(part.top).toBeGreaterThanOrEqual(0);
      expect(part.left + part.width).toBeLessThanOrEqual(1216);
      expect(part.top + part.height).toBeLessThanOrEqual(832);
      expect(part.width / part.height).toBeCloseTo(target[0] / target[1], 1);
    }
  });

  it("changes her, and not one pixel of the other's face", async () => {
    const picture = await sharp({ create: { width: 1216, height: 832, channels: 3, background: "#406080" } }).png().toBuffer();
    const part = bodyOf(faces, 0, size, [832, 1216]);
    expect(await sharp(await cut(picture, part, [832, 1216])).metadata()).toMatchObject({ width: 832, height: 1216 });
    const red = await sharp({ create: { width: 832, height: 1216, channels: 3, background: "#ff0000" } }).png().toBuffer();
    const { data, info } = await sharp(await putBack(picture, red, part, maskOf(part, faces, 0, size, "body"))).raw().toBuffer({ resolveWithObject: true });
    expect(info).toMatchObject({ width: 1216, height: 832, channels: 3 });
    const at = (x: number, y: number) => [...data.subarray((y * 1216 + x) * 3, (y * 1216 + x) * 3 + 3)];
    expect(at(355, 270)).toEqual([255, 0, 0]);
    expect(at(20, 20)).toEqual([64, 96, 128]); // what is behind her stays
    for (let y = 190; y < 330; y += 7) for (let x = 800; x < 910; x += 7) expect(at(x, y)).toEqual([64, 96, 128]);
  });
});

describe("saved combinations", () => {
  let root: string;
  let db: Db;
  let all: Combinations;
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), "azulejo mixes "));
    db = openDb(root);
    all = new Combinations({ db, picture: (job) => job === "there" });
  });
  afterEach(() => { db.close(); rmSync(root, { recursive: true, force: true }); });
  const body = { mix: two({ scene: "plaza", seed: 7 }), prompt: "p", negative: "n", modelName: "RealVisXL", people: ["Fiona", "Aaju"], job: "there" };

  it("keeps every setting over a restart", () => {
    const id = all.save({ ...body, name: "  Fiona and   Aaju " });
    db.close();
    db = openDb(root);
    all = new Combinations({ db, picture: () => false });
    expect(all.view()).toMatchObject([{ id, name: "Fiona and Aaju", mix: body.mix, prompt: "p", negative: "n", modelName: "RealVisXL", people: ["Fiona", "Aaju"], favorite: false, picture: null }]);
  });

  it("renames, duplicates, changes, marks and removes", () => {
    const id = all.save({ ...body, name: "One" });
    const copy = all.duplicate(id);
    expect(all.view().map(({ name }) => name).sort()).toEqual(["One", "One (copy)"]);
    expect(() => all.rename(copy, "one")).toThrow(/Another combination/);
    all.rename(copy, "Two");
    all.favorite(copy, true);
    expect(all.view()[0]).toMatchObject({ name: "Two", favorite: true, picture: "/api/jobs/there/image" });
    all.save({ ...body, id, name: "One", mix: two({ scene: "beach" }), job: undefined });
    expect(all.view().find((each) => each.id === id)).toMatchObject({ mix: { scene: "beach" }, picture: "/api/jobs/there/image" });
    all.remove(copy);
    expect(all.view()).toHaveLength(1);
    for (const wrong of [() => all.remove(copy), () => all.save({ ...body, name: "" }), () => all.save({ name: "x", mix: {} })]) expect(wrong).toThrow();
  });
});
