import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyLook, clothingIn, LOOK_NEGATIVE, matches, NO_FILTER, NO_SETTINGS, PRO_PRESETS, promptOf, ratioOf, readAnalysis, readLooks, SCHEMA, sceneOf, type PromptCard } from "@/lib/prompts";
import { openDb, type Db } from "@/lib/server/db";
import { encodePng } from "@/lib/server/png";
import { Prompts } from "@/lib/server/prompts/prompts";
import { Vision } from "@/lib/server/prompts/vision";
import { AUTO_LOOK, change, configure, forWoman, joinParts, NEW_PREFS, promptParts, readPrefs, requestFor, type Woman } from "@/lib/women";
import type { LocalModel } from "@/lib/models";
import { FakeOllama, SEEN } from "../support/fakeOllama";

const LORA = { sha256: "a".repeat(64), name: "Elif", family: "sdxl", origin: "trained", strength: 0.7, why: "", words: ["elifazl woman"] } as const;
const woman = (id: string, name: string, model: number, words: string[] = []): Woman => ({ id, name, about: null, profile: null, page: null, cover: null, portrait: null, earlier: [], gallery: { model, pictures: 1 }, album: null, loras: [{ ...LORA, name, words }], problem: null, favorite: false, added: false, prefs: NEW_PREFS, looks: [], images: 0 });
const MODEL = { id: "m", name: "RealVisXL", family: "sdxl", variant: "standard", available: true } as LocalModel;

describe("the words for a photograph", () => {
  it("say what was seen, leave out what wasn't, and never carry a trigger word or a hair color", () => {
    const seen = readAnalysis({ ...SEEN, accessories: "none", depth_of_field: "not visible" })!;
    const prompt = promptOf(sceneOf(seen));
    expect(prompt).toMatch(/^A photorealistic half-body portrait of an adult woman, leaning on a railing/);
    for (const part of ["wearing red satin dress", "long loose waves", "on a balcony", "background of white houses and the sea", "warm evening sun from the left"]) expect(prompt).toContain(part);
    expect(prompt).not.toMatch(/not visible|none|dark brown|undefined|null|, ,/);
    expect(seen.kinds).toEqual({ style: "fashion", clothing: "dress", place: "other outdoors", pose: "leaning", light: "golden hour" });
    expect(readAnalysis(JSON.parse(JSON.stringify(seen)))).toEqual(seen); // as it comes back from the database
  });

  it("leave her own colors and a second crop out", () => {
    const scene = sceneOf(readAnalysis({ ...SEEN, colors: "red dress, gray alley, warm skin tones", composition: "centered, head-and-shoulders framing" })!);
    expect(scene).toMatchObject({ color: "red dress, gray alley color palette", composition: "centered" });
    expect(sceneOf(readAnalysis({ ...SEEN, hairstyle: "long straight dark blonde hair, center part", pose: "facing forward, arms and hands not visible" })!)).toMatchObject({ hair: "long straight hair, center part", pose: "facing forward" });
    expect(sceneOf(readAnalysis({ ...SEEN, colors: "white and beige and brown hair" })!).color).toBe("white, beige color palette");
  });

  it("don't take the light of a bar for a studio's", () => {
    const light = (more: object) => readAnalysis({ ...SEEN, light_kind: "studio", ...more })!.kinds.light;
    expect(light({ place_kind: "restaurant", lighting: "warm ambient lighting from chandeliers" })).toBe("indoor lamps");
    expect(light({ place_kind: "city", location: "in a narrow alley", background: "blurred urban buildings", lighting: "soft frontal lighting" })).toBeUndefined();
    expect(light({ place_kind: "studio" })).toBe("studio");
  });

  it("are refused when the model repeats itself or the question, and leave the color of her eyes out", () => {
    const stuck = "...}`? Need answer in English, each text a specific phrase of 4 to 16 words";
    const texts = Object.fromEntries(Object.keys(SEEN).filter((key) => key !== "shot" && !key.endsWith("_kind")).map((key) => [key, stuck]));
    expect(readAnalysis({ ...SEEN, ...texts })).toBeNull();
    expect(readAnalysis({ ...SEEN, ...Object.fromEntries(Object.keys(texts).map((key) => [key, "a woman in soft light"])) })).toBeNull();
    expect(sceneOf(readAnalysis({ ...SEEN, expression: "lips parted, teal eyes, sultry mood" })!).expression).toBe("lips parted, sultry mood");
  });

  it("are refused when they leave out what every portrait has", () => {
    expect(readAnalysis({ ...SEEN, hairstyle: "not visible", expression: "not visible" })).toBeNull();
    expect(sceneOf(readAnalysis({ ...SEEN, location: "in a outdoor street" })!).location).toBe("in an outdoor street");
    expect(sceneOf(readAnalysis({ ...SEEN, location: "city sidewalk" })!).location).toBe("on a city sidewalk");
    expect(sceneOf(readAnalysis({ ...SEEN, location: "in an outdoor terrace" })!).location).toBe("on an outdoor terrace");
    expect(sceneOf(readAnalysis({ ...SEEN, location: "in a beach house" })!).location).toBe("in a beach house");
  });

  it("always describe an adult, and refuse an answer that says nothing", () => {
    const seen = readAnalysis({ ...SEEN, pose: "young girl standing", style: "youthful glamour" })!;
    expect(promptOf(sceneOf(seen))).not.toMatch(/girl|young|youth/i);
    for (const nothing of [null, "text", {}, { ...Object.fromEntries(Object.keys(SEEN).map((key) => [key, "not visible"])) }]) expect(readAnalysis(nothing)).toBeNull();
  });

  it("are the user's own for the 20 presets, and the passages that can change are in them", () => {
    expect(Object.keys(PRO_PRESETS)).toHaveLength(20);
    for (const { prompt, scene, label } of Object.values(PRO_PRESETS)) {
      expect(prompt).toMatch(/adult (?:business)?woman/);
      for (const text of Object.values(scene)) expect(prompt.toLowerCase(), label).toContain(text!.toLowerCase());
    }
  });

  const card = (part: Partial<PromptCard>): PromptCard => ({ key: "photo-1", title: "Elif", picture: "/x", width: 1664, height: 2496, woman: { id: "civitai-1", name: "Elif" }, lora: "Elif", source: "suggested", prompt: "x", negative: null, scene: null, look: null, settings: { ...NO_SETTINGS, ratio: "2:3" }, details: [], kinds: {}, analysis: null, favorite: false, reference: { model: 1, image: 1 }, page: null, ids: null, profile: null, before: null, problem: null, at: 0, ...part });

  it("fill in every setting for the chosen woman, with her own words and LoRA", () => {
    const scene = sceneOf(readAnalysis(SEEN)!);
    const suggested = applyLook(card({ scene, prompt: promptOf(scene) }), LORA.words);
    const setup = configure({ loras: [LORA] } as never, suggested, [MODEL])!;
    expect(setup.prompt).toBe(`elifazl woman, ${promptOf(scene)}`);
    expect(setup).toMatchObject({ ratio: "2:3", strength: 0.7, settings: { negativePrompt: LOOK_NEGATIVE, steps: 30, guidance: 6.5 } });
    expect(requestFor({ id: "civitai-1" }, suggested, setup).woman).toMatchObject({ reference: { model: 1, image: 1 } });
    expect(readPrefs(JSON.parse(JSON.stringify(suggested)))).toEqual(suggested);

    // One choice changes, everything else stays.
    const dressed = configure({ loras: [LORA] } as never, change(suggested, LORA.words, { look: { ...AUTO_LOOK, clothing: "suit" } }), [MODEL])!.prompt;
    expect(dressed).toBe(setup.prompt.replace("wearing red satin dress, gold earrings", "tailored business suit"));
    expect(Object.keys(SCHEMA.properties).slice(0, 3)).toEqual(["shot", "hairstyle", "hair_color"]);
  });

  it("keep an original prompt as it is, and let it be changed", () => {
    const original = applyLook(card({ source: "original", prompt: "portrait of a beautiful woman, soft lighting", settings: { ratio: "3:4", steps: 28, guidance: 7, sampler: "euler_a", seed: null } }), LORA.words);
    expect(original).toMatchObject({ prompt: "elifazl woman, portrait of a beautiful woman, soft lighting", steps: 28, guidance: 7, ratio: "3:4" });
    const preset = PRO_PRESETS.business;
    const worn = applyLook(card({ source: "preset", ...preset, reference: { preset: "business" } }), LORA.words);
    expect(worn.prompt).toBe(`elifazl woman, ${preset.prompt}`);
    expect(change(worn, LORA.words, { look: { ...AUTO_LOOK, location: "paris" } }).prompt).toContain("tailored navy business suit on a Paris boulevard with Haussmann facades, confident expression");
  });

  it("go over to another woman with everything but the last one's identity", () => {
    const mine = { ...NEW_PREFS, prompt: "elifazl woman, reading on a balcony", steps: 35, strength: 0.9, lora: "a".repeat(64), seed: 5, reference: { model: 1, image: 1 } };
    expect(forWoman(mine, ["elifazl woman"], ["saraword"])).toMatchObject({ prompt: "saraword, reading on a balcony", steps: 35, strength: null, lora: null, seed: null, reference: { model: 1, image: 1 } });
    expect(forWoman(mine, ["elifazl woman"], []).prompt).toBe("reading on a balcony");
    expect(forWoman(NEW_PREFS, ["a"], ["b"]).prompt).toBeNull();
  });

  it("leave what was set for a woman herself alone, but not what another look brought", () => {
    const own = { ...NEW_PREFS, strength: 0.9, steps: 40 };
    const worn = applyLook(card({}), [], own);
    expect(worn).toMatchObject({ strength: 0.9, steps: 40 });
    expect(applyLook(card({ settings: { ...NO_SETTINGS, steps: 28 } }), [], own).steps).toBe(28);
    expect(applyLook(card({}), [], { ...worn, steps: 28 })).toMatchObject({ strength: 0.9, steps: null });
    expect(forWoman(worn, [], [], { ...NEW_PREFS, strength: 0.6 }).strength).toBe(0.6);
  });

  it("change the background and the place apart from each other", () => {
    const scene = sceneOf(readAnalysis(SEEN)!);
    const text = (look: object) => joinParts(promptParts([], { ...AUTO_LOOK, ...look }, false, scene));
    expect(text({ background: "sea" })).toMatch(/on a balcony, background of the open sea/);
    expect(text({ location: "paris" })).not.toContain("white houses"); // that was the other place's
  });

  it("are found by any word, and by kind", () => {
    const all = card({ prompt: "Red dress on a Café terrace", kinds: { style: "fashion" }, favorite: true });
    expect(matches(all, { ...NO_FILTER, text: "cafe elif" })).toBe(true);
    expect(matches(all, { ...NO_FILTER, text: "beach" })).toBe(false);
    expect(matches(all, { ...NO_FILTER, kinds: { style: "fashion" }, favorites: true, woman: "civitai-1", source: "suggested" })).toBe(true);
    expect(matches(all, { ...NO_FILTER, kinds: { style: "travel" } })).toBe(false);
    expect(matches(all, { ...NO_FILTER, source: "template" })).toBe(false);
    expect([ratioOf(1664, 2496), ratioOf(1000, 1010), ratioOf(0, 0)]).toEqual(["2:3", "1:1", null]);
  });
});

const TABLE = `Portrait looks
| Civitai model ID | Profile | Title | Preferred ratio | Positive image prompt |
| --- | --- | --- | --- | --- |
| 1 | elif | Clay studio | 4:5 | An adult woman in a cream linen shirt turns toward an open door. Soft light, 50 mm lens. |
| 2 | elif | Night tram | 3:2 | An adult woman in a mustard raincoat sits by a window; $(rm -rf /) <lora:other:1>. |
| 99 | nobody | Snow | 1:1 | An adult woman wearing a grey wool coat and red scarf waits in the snow. |`;

describe("looks from a table", () => {
  it("are read as text, by ID and never by name, from any kind of table", () => {
    const { rows, problems } = readLooks(TABLE);
    expect(problems).toEqual([]);
    expect(rows.map(({ model, profile, ratio }) => [model, profile, ratio])).toEqual([[1, "elif", "4:5"], [2, "elif", "3:2"], [99, "nobody", "1:1"]]);
    const wide = TABLE.split("\n").map((line) => line.replace(/^\| | \|$/g, "").replaceAll(" | ", "    ")).join("\n");
    expect(readLooks(wide).rows).toEqual(rows);
    expect(readLooks("1\tx\tT\t4:5\tone\n1\ty\tT\t4:5\ttwo\n2\tz\tT\tsquare\tthree\n3\tonly two")).toMatchObject({ rows: [{ prompt: "one" }], problems: ["1: its ID is there twice.", "2: its shape isn’t like 4:5.", "3: it doesn’t have five columns."] });
  });

  it("let the clothes be exchanged inside the sentence, and come back", () => {
    const [{ prompt }, , coat] = readLooks(TABLE).rows;
    expect(clothingIn(prompt)).toBe("in a cream linen shirt");
    expect(clothingIn(coat.prompt)).toBe("wearing a grey wool coat and red scarf");
    expect(clothingIn("a quiet street")).toBe("");
    const worn = applyLook({ prompt, negative: null, scene: { clothing: clothingIn(prompt) }, look: null, settings: { ...NO_SETTINGS, ratio: "4:5" }, reference: { preset: "azulejo-portrait-v1/1" }, source: "preset" }, ["elifazl woman"]);
    const suit = change(worn, ["elifazl woman"], { look: { ...AUTO_LOOK, clothing: "suit" } });
    expect(suit.prompt).toBe("elifazl woman, An adult woman wearing tailored business suit turns toward an open door. Soft light, 50 mm lens.");
    expect(change(suit, ["elifazl woman"], { look: AUTO_LOOK }).prompt).toBe(worn.prompt);
    // 4:5 isn't a size of SDXL. The closest one is 3:4, not the usual 2:3.
    expect(configure({ loras: [LORA] } as never, worn, [MODEL])).toMatchObject({ ratio: "3:4", size: [896, 1152] });
    expect(readPrefs(JSON.parse(JSON.stringify(worn)))).toEqual(worn);
  });

  it("carry nobody else's trigger words or commands for the engine", () => {
    const mine = { ...NEW_PREFS, prompt: "elifazl woman, portrait, elifazl woman, soft light <lora:elif:1>" };
    expect(forWoman(mine, ["elifazl woman"], ["saraword"]).prompt).toBe("saraword, portrait, soft light");
    expect(applyLook({ prompt: "saraword, by the sea <lora:x:1>", negative: null, scene: null, look: null, settings: NO_SETTINGS, reference: null, source: "original" }, ["saraword"]).prompt).toBe("saraword, by the sea");
  });
});

describe("reading photographs", () => {
  let root: string;
  let db: Db;
  let ollama: FakeOllama;
  let prompts: Prompts;
  let busy: "training" | "picture" | null;
  let clock: number;
  let free: number;
  const women = [woman("civitai-1", "Elif", 1, ["elifazl woman"]), woman("civitai-2", "Sara", 2)];
  const image = (id: number, model: number, sha: string, more = {}) => ({ id, versionId: null, model, name: model === 1 ? "elif" : "sara", width: 832, height: 1216, prompt: null, negative: null, details: [], createdAt: "2026-01-01", page: `https://civitai.com/images/${id}`, file: path.join(root, "one.png"), sha256: sha, ...more });
  let images: ReturnType<typeof image>[];
  const make = (more = {}) => new Prompts({ db, previews: { references: () => images as never }, women: () => women, vision: new Vision(ollama.url), busy: () => busy, gpu: async () => null, now: () => clock, freeGb: () => free, ...more });
  const until = (done: () => boolean | Promise<boolean>) => vi.waitFor(async () => {
    await prompts.tick();
    if (!(await done())) throw new Error("not yet");
  }, { timeout: 5000, interval: 5 });
  const progress = async () => (await prompts.view()).progress;
  const cards = async () => new Map((await prompts.view(true)).cards!.map((card) => [card.key, card]));

  beforeEach(async () => {
    root = mkdtempSync(path.join(tmpdir(), "azulejo prompts "));
    writeFileSync(path.join(root, "one.png"), encodePng(8, 8, new Uint8Array(192).fill(90)));
    db = openDb(root);
    ollama = await new FakeOllama().start();
    [busy, clock, free] = ["training", 1_000_000, 50];
    images = [image(11, 1, "b".repeat(64)), image(12, 1, "c".repeat(64), { prompt: "portrait, soft light <lora:x:1>", negative: "blur", details: [["Steps", "28"], ["Sampler", "Euler a"]] }), image(21, 2, "b".repeat(64)), image(22, 2, "d".repeat(64), { file: null, sha256: null })];
    prompts = make();
  });
  afterEach(async () => {
    await prompts.close();
    ollama.stop();
    db.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("reads the photographs of a linked album too, once each, under the name of the woman with that LoRA", async () => {
    const photo = { sha256: "f".repeat(64), file: path.join(root, "one.png"), lora: LORA.sha256, name: "Hana", width: 600, height: 800, at: 1 };
    await prompts.close();
    const hana = { ...women[0], id: "lora-hana", name: "Hana" };
    prompts = make({ photos: { references: () => [photo, { ...photo, sha256: "e".repeat(64) }, { ...photo, sha256: "9".repeat(64) }] }, women: () => [hana] });
    const key = `google-${photo.sha256}`;
    expect((await cards()).get(key)).toMatchObject({ title: "Hana", woman: { id: "lora-hana" }, prompt: null, reference: { photo: photo.sha256 }, page: null, picture: `/api/photos/file?image=${photo.sha256}` });
    prompts.start();
    await until(async () => (await progress()).state === "finished");
    expect((await cards()).get(key)).toMatchObject({ source: "suggested", prompt: expect.stringContaining("adult woman") });
    expect(prompts.hair().get(LORA.sha256)).toBeTruthy(); // her own hair, by her LoRA
    expect(prompts.hair().has("0".repeat(64))).toBe(false);
  });

  it("does nothing until it is started, then reads each picture once, on the processor, with a model of this computer", async () => {
    await prompts.tick();
    expect(await progress()).toMatchObject({ state: "paused", references: 4, unique: 2, originals: 1, missing: 1, done: 0, remaining: 2 });
    expect(ollama.asked).toHaveLength(0);
    prompts.start();
    await until(async () => (await progress()).state === "finished");
    expect(ollama.asked.map(({ model, options }) => [model, options.num_gpu])).toEqual([["sees:latest", 0], ["sees:latest", 0]]);
    expect(ollama.asked[0].options.num_thread).toBeLessThanOrEqual(8);
    const all = await cards();
    expect(all.get("photo-11")).toMatchObject({ source: "suggested", title: "Elif", woman: { id: "civitai-1" } });
    expect(all.get("photo-21")!.prompt).toBe(all.get("photo-11")!.prompt); // the same picture
    expect(all.get("photo-12")!.details[0]).toEqual(["Prompt as published", "portrait, soft light <lora:x:1>"]);
    expect(all.get("photo-12")).toMatchObject({ source: "original", prompt: "portrait, soft light", negative: "blur", settings: { steps: 28, sampler: "euler_a" } });
    expect(all.has("photo-22")).toBe(false);
  });

  it("uses the graphics card when it is free, and leaves it at once when a training needs it", async () => {
    busy = null;
    ollama.answer = (call) => (call === 1 ? null : SEEN);
    prompts.start();
    await until(() => ollama.asked.length === 1);
    expect(ollama.asked[0].options).not.toHaveProperty("num_gpu");
    expect(ollama.asked[0].options.draft_num_predict).toBe(0); // its helper would fill the card
    expect((await progress()).device).toBe("graphics card");
    busy = "training";
    await until(() => ollama.asked.length === 2);
    expect([ollama.given_up, ollama.unloaded]).toEqual([1, 1]);
    expect(ollama.asked[1]).toMatchObject({ images: ollama.asked[0].images, options: { num_gpu: 0 } });
    await until(async () => (await progress()).state === "finished");
    expect(await progress()).toMatchObject({ done: 2, failed: 0 });
  });

  it("moves a model from the processor to the graphics card, and leaves it there", async () => {
    busy = null;
    ollama.loaded = [{ name: "sees:latest", size: 100, size_vram: 0 }];
    prompts.start();
    await until(() => ollama.asked.length === 1);
    expect(ollama.unloaded).toBe(1);
    ollama.loaded = [{ name: "sees:latest", size: 100, size_vram: 94 }];
    await until(async () => (await progress()).state === "finished");
    expect(ollama.unloaded).toBe(1);
  });

  it("lets the processor read while the graphics card is full, without counting it as a failure", async () => {
    busy = null;
    ollama.full = "model runner has unexpectedly stopped: cudaMalloc failed: out of memory";
    prompts.start();
    await until(async () => (await progress()).state === "finished");
    expect(ollama.asked.map(({ options }) => options.num_gpu)).toEqual([undefined, 0, 0]);
    expect(ollama.unloaded).toBe(1); // the memory is free again
    ollama.full = null;
    clock += 10 * 60_000;
    images.push(image(13, 1, "e".repeat(64)));
    await until(async () => (await progress()).state === "finished");
    expect(ollama.asked.at(-1)!.options).not.toHaveProperty("num_gpu");
    expect(await progress()).toMatchObject({ done: 3, failed: 0, message: null });
  });

  it("learns the color of a woman's hair from her photographs", async () => {
    images.push(image(13, 1, "e".repeat(64)));
    prompts.start();
    await until(async () => (await progress()).done === 2);
    expect(prompts.hair().size).toBe(0); // two photographs are too few
    await until(async () => (await progress()).state === "finished");
    expect([...prompts.hair()]).toEqual([[1, "dark brown hair"]]);
  });

  it("pauses, goes on after a restart, and never reads a picture again", async () => {
    ollama.answer = (call) => (call === 2 ? null : SEEN);
    prompts.start();
    await until(() => ollama.asked.length === 2);
    await prompts.close(); // the server ends in the middle of the second picture
    prompts = make();
    ollama.answer = () => SEEN;
    await until(async () => (await progress()).state === "finished"); // by itself
    expect(ollama.asked).toHaveLength(3);
    images.push(image(13, 1, "e".repeat(64)));
    await prompts.pause();
    await prompts.tick();
    expect(await progress()).toMatchObject({ state: "paused", remaining: 1 });
    expect(ollama.asked).toHaveLength(3);
  });

  it("tries a picture three times, tells why it failed, and tries again when asked", async () => {
    images = [images[0]];
    ollama.answer = () => "not an answer";
    prompts.start();
    await until(async () => {
      clock += 60_000;
      return (await progress()).failed === 1;
    });
    expect(ollama.asked).toHaveLength(3);
    expect((await cards()).get("photo-11")).toMatchObject({ source: null, prompt: null, problem: expect.stringMatching(/couldn’t be used/) });
    // The same question again would only get the same answer.
    expect(ollama.asked.map(({ options }) => [options.temperature, options.seed])).toEqual([[0, 0], [0.4, 1], [0.4, 2]]);
    ollama.answer = () => SEEN;
    prompts.retry();
    await until(async () => (await progress()).done === 1);
    expect((await progress()).failed).toBe(0);
  });

  it("reads a photograph again when asked, and keeps the old result and the user's words if nothing better comes", async () => {
    prompts.start();
    await until(async () => (await progress()).state === "finished");
    prompts.edit("photo-21", "my words", null);
    ollama.answer = () => ({ ...SEEN, clothing: "blue linen dress" });
    prompts.again(["photo-11"]);
    expect(await progress()).toMatchObject({ remaining: 1, done: 1 });
    expect((await cards()).get("photo-11")!.prompt).toContain("red satin dress"); // until the new one is there
    await until(async () => (await progress()).state === "finished");
    expect((await cards()).get("photo-11")!.prompt).toContain("blue linen dress");
    expect((await cards()).get("photo-21")).toMatchObject({ prompt: "my words", before: "suggested" });
    ollama.answer = () => "not an answer";
    prompts.again(["photo-11"]);
    await until(async () => {
      clock += 60_000;
      return (await progress()).state === "finished";
    });
    expect((await progress()).failed).toBe(0);
    expect((await cards()).get("photo-11")!.prompt).toContain("blue linen dress");
    expect(() => prompts.again(["preset-seville"])).toThrow();
  });

  it("waits for memory and for Ollama, without blaming a picture", async () => {
    free = 2;
    prompts.start();
    await vi.waitFor(async () => expect((await progress()).message).toMatch(/Waiting for memory/));
    expect(ollama.asked).toHaveLength(0);
    free = 50;
    ollama.stop();
    clock += 60_000;
    await until(async () => (await progress()).state === "unavailable");
    await ollama.start();
    await until(async () => {
      clock += 60_000;
      return (await progress()).state === "finished";
    });
    expect((await progress()).failed).toBe(0);
  });

  it("never shows a picture to a model or an address that isn't on this computer", async () => {
    ollama.models = ollama.models.slice(0, 3);
    prompts.start();
    await vi.waitFor(async () => expect((await progress()).message).toMatch(/no vision model/));
    expect(ollama.asked).toHaveLength(0);
    for (const address of ["https://ollama.com", "http://192.168.1.5:11434", "http://127.0.0.1.example.com:80", "off"]) await expect(new Vision(address).model()).rejects.toThrow(/turned off/);
  });

  it("keeps hearts, the user's words and templates, and gives the first words back", async () => {
    prompts.start();
    await until(async () => (await progress()).state === "finished");
    const first = (await cards()).get("photo-11")!.prompt;
    prompts.favorite("photo-11", true);
    prompts.edit("photo-11", "my own words", null);
    expect((await cards()).get("photo-11")).toMatchObject({ prompt: "my own words", source: "edited", favorite: true });
    const copy = prompts.duplicate("photo-11");
    prompts.rename(copy, "Balcony");
    prompts.edit(copy, "words of the copy", "fog");
    prompts.restore("photo-11");
    prompts = make(); // after a restart
    let all = await cards();
    expect(all.get("photo-11")).toMatchObject({ prompt: first, source: "suggested", favorite: true });
    expect(all.get(copy)).toMatchObject({ title: "Balcony", prompt: "words of the copy", negative: "fog", source: "edited", picture: all.get("photo-11")!.picture, woman: { name: "Elif" } });
    prompts.remove(copy);
    all = await cards();
    expect(all.has(copy)).toBe(false);
    expect([...all.keys()].filter((key) => key.startsWith("preset-"))).toHaveLength(20);
    for (const wrong of [() => prompts.remove("photo-11"), () => prompts.edit("photo-11", " ", null), () => prompts.edit("photo-99", "x", null), () => prompts.save("", { prompt: "x" })]) expect(wrong).toThrow();
  });

  it("imports a table once, and keeps hearts and changes when it comes again", async () => {
    expect(prompts.import(TABLE)).toEqual({ rows: 3, added: 3, known: 0, problems: [] });
    const [one, two, nobody] = ["1", "2", "99"].map((id) => `preset-azulejo-portrait-v1/${id}`);
    let all = await cards();
    expect(all.get(one)).toMatchObject({ title: "Clay studio", woman: { name: "Elif" }, source: "preset", settings: { ratio: "4:5" }, picture: null });
    expect(all.get(two)).toMatchObject({ woman: { name: "Sara" }, profile: "elif" }); // the number counts, not the name
    expect(all.get(nobody)).toMatchObject({ woman: null, profile: "nobody", source: "preset" });
    expect([...all.values()].filter((card) => matches(card, { ...NO_FILTER, source: "unassigned" })).map(({ key }) => key)).toEqual([nobody]);
    prompts.favorite(one, true);
    prompts.edit(one, "my own version", null);
    prompts = make();
    expect(prompts.import(TABLE.replace("Soft light", "Hard light"))).toEqual({ rows: 3, added: 0, known: 3, problems: [] });
    all = await cards();
    expect(all.get(one)).toMatchObject({ prompt: "my own version", source: "edited", before: "preset", favorite: true });
    prompts.restore(one);
    expect((await cards()).get(one)).toMatchObject({ prompt: expect.stringContaining("Soft light"), before: null });
    expect([...all.values()].filter(({ profile }) => profile !== null)).toHaveLength(3);
    for (const wrong of ["", "no table", 5]) expect(() => prompts.import(wrong)).toThrow();
  });

  it("takes over what a separate copy made, once, and goes on where that one was", async () => {
    prompts.start();
    await until(async () => (await progress()).done === 1);
    await prompts.close();
    prompts.favorite("photo-12", true);
    prompts.import(TABLE);
    const rows = Object.fromEntries(["image_prompts", "prompt_notes", "prompt_templates", "prompt_presets"].map((table) => [table, db.prepare(`SELECT * FROM ${table}`).all()]));
    const handover = path.join(root, "prompts.json");
    writeFileSync(handover, JSON.stringify({ ...rows, running: true }));
    db.close();
    db = openDb(path.join(root, "main"));
    prompts = make({ handover });
    expect(existsSync(handover)).toBe(false);
    expect(await progress()).toMatchObject({ done: 1, remaining: 1, state: "waiting" });
    expect((await cards()).get("photo-12")!.favorite).toBe(true);
    expect(prompts.import(TABLE)).toMatchObject({ added: 0, known: 3 });
    await until(async () => (await progress()).state === "finished");
  });
});

describe("the bridge to Ollama", () => {
  let root: string;
  let ollama: FakeOllama;
  let bridge: ChildProcess;
  const socket = () => path.join(root, "ollama.sock");
  const ask = (method: string, url: string, body?: object) => new Promise<number>((resolve, reject) => {
    request({ socketPath: socket(), method, path: url, headers: { "Content-Type": "application/json" } }, (response) => (response.resume(), resolve(response.statusCode!))).on("error", reject).end(body && JSON.stringify(body));
  });
  beforeEach(async () => {
    root = mkdtempSync(path.join(tmpdir(), "azb-"));
    ollama = await new FakeOllama().start();
    bridge = spawn("python3", ["-I", path.resolve("docker/vision-bridge.py"), socket()], { env: { ...process.env, AZULEJO_OLLAMA_PORT: String(ollama.port) }, stdio: "ignore" });
    await vi.waitFor(() => expect(existsSync(socket())).toBe(true), { timeout: 5000 });
  });
  afterEach(() => {
    bridge.kill();
    ollama.stop();
    rmSync(root, { recursive: true, force: true });
  });

  it("passes on questions about pictures to a model here, and nothing else", async () => {
    expect(statSync(socket()).mode & 0o777).toBe(0o600);
    writeFileSync(path.join(root, "a.png"), encodePng(8, 8, new Uint8Array(192).fill(90)));
    const vision = new Vision(socket());
    expect(await vision.model()).toEqual({ name: "sees:latest", size: 1e9 });
    const look = (signal: AbortSignal) => vision.look(path.join(root, "a.png"), "sees:latest", { gpu: false, threads: 2, signal });
    expect((await look(new AbortController().signal)).clothing).toBe("red satin dress");
    for (const [method, url, body] of [["POST", "/api/generate", {}], ["DELETE", "/api/delete", { model: "sees:latest" }], ["POST", "/api/pull", { model: "x" }], ["POST", "/api/chat", { model: "far-away:cloud" }], ["POST", "/api/chat", { model: "disguised" }]] as const) expect(await ask(method, url, body), url).toBe(403);
    expect(ollama.asked).toHaveLength(1);

    // Giving up here ends the work there.
    ollama.answer = () => null;
    const stop = new AbortController();
    const given = expect(look(stop.signal)).rejects.toThrow();
    await vi.waitFor(() => expect(ollama.asked).toHaveLength(2));
    stop.abort();
    await given;
    await vi.waitFor(() => expect(ollama.given_up).toBe(1));
    ollama.stop();
    expect(await ask("GET", "/api/version")).toBe(503);
  });
});
