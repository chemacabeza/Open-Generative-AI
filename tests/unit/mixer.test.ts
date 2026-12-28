import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  buildMix, EMPTY_MIX, EXAMPLES, freeze, kindByName, mixFrom, mixOf, movePerson, named, newCharacter, OUTFITS, PHOTOGRAPHY, randomMix, readMix, SCENE_CARDS, SCENES, withExtra, withoutPerson, withPerson, type MixContext, type MixState,
} from "../../src/lib/mixer";
import type { LocalModel } from "../../src/lib/models";
import { Combinations } from "../../src/lib/server/combinations";
import { openDb, type Db } from "../../src/lib/server/db";
import { bodyChange, bodyOf, cut, expected, headOf, inOrder, maskOf, putBack, type Box } from "../../src/lib/server/local/people";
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
  it("offers sixteen scenes, ten outfits and twelve kinds of photography", () => {
    expect([SCENE_CARDS, OUTFITS, PHOTOGRAPHY].map((each) => Object.keys(each).length)).toEqual([16, 10, 12]);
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

  it.each([["retro_neon", "style"], ["SDXL_FILM_PHOTOGRAPHY_STYLE_V1", "photography"], ["pumpsheel", "clothing"], ["sd_xl_offset_example", "lighting"], ["xyz", "other"]])("offers %s under %s", (name, kind) => expect(kindByName(name)).toBe(kind));

  it("ignores nonsense instead of failing", () => {
    for (const each of [null, 5, "x", [], { people: [{ id: "../x" }, 3], extras: [{ sha256: "short" }], scene: "constructor", steps: 1e9, seed: -1 }]) expect(readMix(each)).toEqual(EMPTY_MIX);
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

describe("passes for each person", () => {
  const size = [1216, 832] as const;
  const faces: Box[] = [{ left: 300, top: 200, width: 110, height: 140 }, { left: 800, top: 190, width: 110, height: 140 }];

  it("sorts faces from left to right, ignores small ones behind, and refuses another person", () => {
    expect(inOrder([faces[1], faces[0]], 2)).toEqual(faces);
    expect(inOrder([...faces, { left: 5, top: 5, width: 20, height: 25 }], 2)).toEqual(faces);
    expect(inOrder([...faces, { left: 550, top: 190, width: 100, height: 130 }], 2)).toBeNull();
    expect(inOrder([faces[0]], 2)).toBeNull();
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
