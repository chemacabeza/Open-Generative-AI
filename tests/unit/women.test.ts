import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { JobInput } from "@/lib/jobs";
import type { LocalModel } from "@/lib/models";
import { openDb, SCHEMA_VERSION, type Db } from "@/lib/server/db";
import { JobService } from "@/lib/server/jobService";
import { LocalAi } from "@/lib/server/local/localAi";
import { encodePng } from "@/lib/server/png";
import { Previews } from "@/lib/server/previews/previews";
import { ImageStorage } from "@/lib/server/storage";
import type { Trained } from "@/lib/server/training/training";
import { parseCreateRequest, WOMAN } from "@/lib/server/validation";
import { testedStrength, Women } from "@/lib/server/women/women";
import { AUTO_LOOK, change, CHOICES, configure, DEFAULT_NEGATIVE, hairOf, joinParts, NEW_PREFS, promptParts, randomLocation, randomOutfit, randomStyle, readPrefs, replacedModel, requestFor, STYLES, surprise, triggersOf, type Choice, type Look, type StyleId, type WomanLora } from "@/lib/women";
import { fakeCheckpoint, TENSORS } from "../support/fakeCheckpoint";
import { fakeLora, LORA } from "../support/fakeLora";
import { FakeCivitai } from "../support/fakeRemote";

const DEFAULT = "A photorealistic professional portrait of an adult woman, natural facial expression, realistic skin texture, beautifully detailed eyes, elegant casual clothing, natural proportions, soft cinematic lighting, professional 85mm portrait photography, shallow depth of field, realistic shadows, natural colors, sophisticated composition, highly detailed editorial photography.";
const text = (look: Partial<Look>, words: string[] = [], improved = false) => joinParts(promptParts(words, { ...AUTO_LOOK, ...look }, improved));

describe("the prompt", () => {
  it("is the agreed one when nothing is chosen, with verified trigger words first", () => {
    expect(text({})).toBe(DEFAULT);
    expect(text({}, ["sofiaazl woman"])).toBe(`sofiaazl woman, ${DEFAULT}`);
  });

  it("changes with every single choice, and always asks for an adult", () => {
    for (const choice of Object.keys(CHOICES) as Choice[]) {
      const all = Object.keys(CHOICES[choice]).map((key) => text({ [choice]: key }));
      expect(new Set(all).size, choice).toBe(all.length);
      for (const each of all) expect(each).toContain("of an adult woman");
    }
    const styles = (Object.keys(STYLES) as StyleId[]).map((style) => text({ style }));
    expect(new Set(styles).size).toBe(styles.length);
    expect(text({ style: "evening" })).toContain("long evening dress");
    expect(text({ style: "evening", clothing: "jeans" })).toMatch(/blue jeans(?!.*evening dress)/); // a choice counts more than the style
  });

  it("works a choice into the user's own text, and leaves the rest of it alone", () => {
    const mine = { ...NEW_PREFS, prompt: "sofiaazl woman, reading a book, elegant casual clothing, soft cinematic lighting." };
    const dressed = change(mine, ["sofiaazl woman"], { look: { ...AUTO_LOOK, clothing: "suit" } });
    expect(dressed.prompt).toBe("sofiaazl woman, reading a book, tailored business suit, soft cinematic lighting.");
    const placed = change(dressed, ["sofiaazl woman"], { look: { ...dressed.look, location: "paris" } });
    expect(placed.prompt).toBe("sofiaazl woman, reading a book, tailored business suit, soft cinematic lighting, on a Paris boulevard with Haussmann facades.");
    const back = change(placed, ["sofiaazl woman"], { look: { ...placed.look, location: "auto" } });
    expect(back.prompt).toBe(dressed.prompt);
    expect(change(NEW_PREFS, [], { improved: true })).toMatchObject({ prompt: null, improved: true });
  });

  it("finds looks that go together", () => {
    let seed = 1;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let at = 0; at < 400; at++) {
      const look = surprise(AUTO_LOOK, random);
      expect(look.style).not.toBe("auto");
      if (look.location === "beach") expect(["summer-dress", "casual", "sportswear"]).toContain(look.clothing);
      if (look.location === "studio") expect(["studio", "cinematic"]).toContain(look.lighting);
      if (look.style === "business") expect(look.clothing).toBe("suit");
      const other = randomOutfit(look, random);
      expect(other).toEqual({ ...look, clothing: other.clothing });
      if (look.location === "beach") expect(["summer-dress", "casual", "sportswear"]).toContain(other.clothing);
    }
    const dressed = { ...AUTO_LOOK, clothing: "evening-dress", lighting: "daylight" };
    for (let at = 0; at < 50; at++) expect(["paris", "streets", "hotel", "restaurant", "studio"]).toContain(randomLocation(dressed, random).location);
    expect(randomStyle({ ...AUTO_LOOK, style: "beach" }, random).style).not.toBe("beach");
  });
});

const model = (name: string, more: Partial<LocalModel> = {}): LocalModel => ({ id: `id-${name}`, name, path: `/models/${name}`, family: "sdxl", variant: "standard", size: 7e9, sha256: null, source: null, available: true, ...more });
const lora: WomanLora = { sha256: "a".repeat(64), name: "sofia", family: "sdxl", origin: "trained", strength: 0.7, why: "", words: ["sofiaazl woman"] };

describe("the settings", () => {
  const models = [model("animaPencilXL"), model("v1-5", { family: "sd1" }), model("sd_xl_base_1.0"), model("sdxl-turbo", { variant: "turbo" }), model("juggernautXL"), model("RealVisXL_V5.0", { available: false })];

  it("are complete without any choice, on the best photographic model that is here", () => {
    const setup = configure({ loras: [lora] }, NEW_PREFS, models)!;
    expect(setup).toMatchObject({ model: { name: "juggernautXL" }, size: [832, 1216], ratio: "2:3", strength: 0.7 });
    expect(setup.settings).toMatchObject({ steps: 30, guidance: 6.5, seed: null, sampler: "euler_a", negativePrompt: DEFAULT_NEGATIVE, loras: [{ sha256: lora.sha256, strength: 0.7 }] });
    expect(setup.models.map(({ name }) => name)).toEqual(["juggernautXL", "sd_xl_base_1.0", "animaPencilXL", "sdxl-turbo"]);
    const input = requestFor({ id: "civitai-1" }, NEW_PREFS, setup);
    const request = randomUUID();
    const info = { id: setup.model.id, label: "x", mode: "local" as const, ratios: ["2:3"], variant: "standard" as const };
    expect(parseCreateRequest({ requestId: request, ...input }, () => info).input).toEqual(input); // the server takes it exactly as it is
  });

  it("follow the model's family, and never pair a LoRA with another one", () => {
    const old = { ...lora, family: "sd1" as const };
    expect(configure({ loras: [old] }, NEW_PREFS, models)).toMatchObject({ model: { name: "v1-5" }, size: [512, 768] });
    expect(configure({ loras: [old] }, { ...NEW_PREFS, model: "id-juggernautXL" }, models)!.model.name).toBe("v1-5");
    const gone = { ...NEW_PREFS, model: "id-juggernautXL" };
    expect(replacedModel(gone, configure({ loras: [old] }, gone, models))).toMatch(/isn’t available.*v1-5 is used instead/);
    expect(replacedModel(NEW_PREFS, configure({ loras: [old] }, NEW_PREFS, models))).toBeNull();
    expect(replacedModel(gone, configure({ loras: [lora] }, gone, models))).toBeNull(); // it is there, and goes with this LoRA
    expect(configure({ loras: [{ ...lora, family: "flux" }] }, NEW_PREFS, models)).toBeNull();
    const turbo = configure({ loras: [lora] }, { ...NEW_PREFS, model: "id-sdxl-turbo" }, models)!;
    expect(turbo).toMatchObject({ settings: { steps: 4, guidance: 1 }, negative: false, size: [512, 768] });
    expect(configure({ loras: [] }, NEW_PREFS, models)).toBeNull();
  });

  it("read back only what could have been saved", () => {
    expect(readPrefs({ steps: 900, strength: "x", look: { style: "nope", clothing: "suit" }, seed: 7, quality: "best", extra: 1 })).toEqual({ ...NEW_PREFS, look: { ...AUTO_LOOK, clothing: "suit" }, seed: 7, quality: "best" });
    expect(readPrefs(null)).toEqual(NEW_PREFS);
    expect(WOMAN.test("civitai-12")).toBe(true);
    expect(WOMAN.test("../x")).toBe(false);
  });

  it("use another strength only when the tests were clearly better with it", () => {
    expect(testedStrength([{ strength: 0.4, likeness: 0.5 }, { strength: 0.7, likeness: 0.726 }, { strength: 1, likeness: 0.757 }]).strength).toBe(0.7);
    expect(testedStrength([{ strength: 0.7, likeness: 0.5 }, { strength: 1, likeness: 0.7 }]).strength).toBe(1);
    expect(testedStrength([]).strength).toBe(0.7);
    // A face that is small in a long scene needs more of the LoRA than a close-up.
    const scenes = [0.4, 0.3, 0.55, 0.45, 0.56, 0.46].map((likeness, at) => ({ strength: [0.7, 0.9, 1][Math.floor(at / 2)], likeness }));
    expect(testedStrength([{ strength: 0.7, likeness: 0.8 }], scenes)).toMatchObject({ strength: 0.9, why: expect.stringContaining("0.50") });
  });

  it("knows the color of her hair only when most of her photographs agree", () => {
    expect(hairOf(["red", "auburn", "red-orange", "copper"])).toBe("red hair");
    expect(hairOf(["brown", "dark brown", "medium brown", "light brown", "blonde"])).toBe("brown hair");
    expect(hairOf(["dark brown", "black", "dark brown", "black"])).toBe("dark hair");
    expect(hairOf(["platinum blonde", "golden blonde", "light"])).toBeNull();
    expect(hairOf(["red", "blonde", "black", "gray"])).toBeNull();
    expect(hairOf([])).toBeNull();
  });
});

describe("the database", () => {
  it("gets the new columns whether it is new or from version 5, keeps every entry, and can be opened again and again", () => {
    const root = mkdtempSync(path.join(tmpdir(), "azulejo women db "));
    try {
      const columns = (db: Db) => (db.prepare("SELECT name FROM pragma_table_info('jobs')").all() as { name: string }[]).map(({ name }) => name).sort();
      const fresh = openDb(path.join(root, "new"));
      const wanted = columns(fresh);
      expect(wanted).toEqual(expect.arrayContaining(["woman", "look", "reference"]));
      fresh.close();

      // As version 5 left it, with an entry, a preset and an album.
      const old = openDb(path.join(root, "old"));
      old.exec("ALTER TABLE jobs DROP COLUMN outcome; DROP TABLE women_covers; ALTER TABLE jobs DROP COLUMN regenerated; ALTER TABLE jobs DROP COLUMN saved_at; DROP TABLE women_photos; DROP TABLE combinations; DROP TABLE picture_quality; ALTER TABLE photo_datasets DROP COLUMN album; DROP TABLE lora_people; DROP TABLE prompt_presets; DROP TABLE image_prompts; DROP TABLE prompt_notes; DROP TABLE prompt_templates; DROP TABLE prompt_settings; ALTER TABLE jobs DROP COLUMN reference; DROP INDEX jobs_woman; DROP TABLE women; ALTER TABLE jobs DROP COLUMN woman; ALTER TABLE jobs DROP COLUMN look; PRAGMA user_version = 5;");
      old.prepare("INSERT INTO jobs (id, input_hash, mode, model, prompt, aspect_ratio, status, tracking_since, created_at, image_file, settings) VALUES ('a', 'h', 'local', 'm', 'old one', '2:3', 'completed', 1, 1, 'a.png', '{\"steps\":20}')").run();
      old.prepare("INSERT INTO presets (id, kind, name, value, created_at) VALUES ('p', 'image', 'mine', '{}', 1)").run();
      old.prepare("INSERT INTO photo_albums (id, url, added_at) VALUES ('x', 'https://photos.example/x', 1)").run();
      const before = old.prepare("SELECT * FROM jobs").get() as object;
      old.close();
      for (let time = 0; time < 3; time++) {
        const db = openDb(path.join(root, "old"));
        expect(db.pragma("user_version", { simple: true })).toBe(SCHEMA_VERSION);
        expect(columns(db)).toEqual(wanted);
        expect(db.prepare("SELECT * FROM jobs").all()).toEqual([{ ...before, woman: null, look: null, reference: null, regenerated: null, saved_at: null, outcome: null }]);
        expect(db.prepare("SELECT (SELECT count(*) FROM presets) + (SELECT count(*) FROM photo_albums) AS n").get()).toEqual({ n: 2 });
        expect(db.pragma("integrity_check", { simple: true })).toBe("ok");
        if (time === 0) db.prepare("INSERT INTO women (id, favorite, added_at) VALUES ('civitai-1', 1, 1)").run();
        expect(db.prepare("SELECT favorite FROM women").all()).toEqual([{ favorite: 1 }]);
        db.close();
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("the women", () => {
  let root: string;
  let civitai: FakeCivitai;
  let local: LocalAi;
  let previews: Previews;
  let db: Db;
  let jobs: JobService;
  let trained: Trained[];
  let women: Women;
  const drive = (...parts: string[]) => path.join(root, "loras", ...parts);
  const sha = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");
  const at = (name: string) => women.view().women.find((each) => each.name === name)!;
  const picture = (id: number) => ({ id, bytes: encodePng(90, 120, new Uint8Array(90 * 120 * 3).fill(id % 200)) });
  const fictional = (rest: string) => `<p>A completely fictional character, portrayed as a woman from Spain and depicted as being ${rest}.</p>`;
  const hair = new Map<number, string>();
  const start = () => (women = new Women({ db, local, previews, training: { trained: () => trained, progress: () => null }, jobs, images: null, hair: () => hair }));
  const look = async () => {
    local.look();
    await local.loras.settled();
  };
  const idle = async () => {
    for (let count = 0; count < 500 && previews.view().task; count++) await new Promise((resolve) => setTimeout(resolve, 10));
  };
  const make = async (id: string) => {
    const input: JobInput = { mode: "local", model: "m", prompt: "p", aspectRatio: "2:3", woman: { id, look: { ...AUTO_LOOK, style: "beach" } } };
    const { job, submission } = jobs.create(randomUUID(), input);
    await submission;
    await new Promise((resolve) => setTimeout(resolve, 520));
    await jobs.tick();
    return job.id;
  };

  beforeEach(async () => {
    root = mkdtempSync(path.join(tmpdir(), "azulejo women "));
    for (const each of ["engine", "loras", "home"]) mkdirSync(path.join(root, each));
    writeFileSync(path.join(root, "engine/sd-cli"), "#!/bin/sh\nprintf 'CPU\\tTest CPU\\n'\n", { mode: 0o755 });
    trained = [];
    hair.clear();
    civitai = await new FakeCivitai().start();
    const file = (name: string) => readFileSync(fakeLora(drive(`${name}.safetensors`), name));
    const model = (id: number, name: string, description: string, bytes: Buffer, more = {}) => ({ id, name, description, versions: [{ id: id * 10, name: "V1", files: [{ id: id * 100, bytes }], images: [picture(id * 1000)], ...more }] });
    civitai.models = [
      model(11, "sofia", fictional("27 years old"), file("one")),
      model(12, "Sofia", fictional("30 years old"), file("two"), { words: ["sofiatwo"] }),
      model(13, "young", fictional("16 years old"), file("three")),
      model(14, "Pedro", "<p>A completely fictional man, 30 years old.</p>", file("four")),
      model(15, "Style", "<p>Colors of a woman at dusk.</p>", file("five")),
      model(16, "Nuria", fictional("24 years old. Recommended strength: 0.8"), Buffer.from(readFileSync(fakeLora(path.join(root, "nuria.safetensors"), "six"))), { words: ["nuriaword"] }),
    ];
    file("nobody_lora");
    local = new LocalAi(path.join(root, "data"), path.join(root, "engine"), { home: path.join(root, "home"), loraFolder: path.join(root, "loras"), modelFolder: path.join(root, "models"), civitai: civitai.url, civitaiKey: civitai.key, free: () => 1e12 });
    await local.add(fakeCheckpoint(path.join(root, "models/RealVisXL.safetensors"), TENSORS.sdxl));
    local.chooseDownloadFolder(drive());
    await look();
    db = openDb(path.join(root, "data"));
    previews = new Previews({ db, folder: drive("Previews"), data: path.join(root, "data"), loras: () => local.loras.list(), civitai: civitai.url });
    previews.sync("maker");
    await idle();
    const bytes = encodePng(8, 12, new Uint8Array(8 * 12 * 3));
    jobs = new JobService({ db, storage: new ImageStorage(path.join(root, "data")), providers: { local: { submit: async () => ({ providerJobId: randomUUID() }), check: async () => ({ state: "completed", load: async () => bytes }) } } });
    start();
  });
  afterEach(async () => {
    await previews.close();
    await local.close();
    db.close();
    civitai.stop();
    rmSync(root, { recursive: true, force: true });
  });

  it("are found by what their pages say, never by a file's name", () => {
    const { women: found, candidates } = women.view();
    expect(found.map(({ id, name, about }) => [id, name, about])).toEqual([["civitai-11", "Sofia", "27, from Spain"], ["civitai-12", "Sofia 2", "30, from Spain"]]);
    expect(found[0]).toMatchObject({ gallery: { model: 11, pictures: 1 }, problem: null, prefs: NEW_PREFS, added: false, loras: [{ origin: "published", strength: 0.7, words: [] }] });
    expect(found[0].cover).toContain("model=11");
    expect(found[1].loras[0].words).toEqual(["sofiatwo"]);
    // A minor and a man are never offered. What isn't clear is left to the user.
    expect(candidates.map(({ name }) => name).sort()).toEqual(["Nobody", "Style"]);
  });

  it("use a LoRA that was trained here and passed its test, with its trigger word", async () => {
    const own = sha(fakeLora(drive("sofia_sdxl_v1.safetensors"), "own"));
    const other = sha(fakeLora(drive("vera_sdxl_v1.safetensors"), "vera"));
    await look();
    const base: Trained = { sha256: own, dataset: "sofia", name: "sofia", trigger: "sofiaazl", subject: "woman", modelId: 11, good: null, tested: [], scenes: [] };
    trained = [base, { ...base, sha256: other, dataset: "vera", name: "vera", trigger: "veraazl", modelId: null, good: true }];
    expect(at("Sofia").loras.map(({ origin }) => origin)).toEqual(["published", "trained"]); // not tested yet
    trained[0] = { ...base, good: true, tested: [{ strength: 0.7, likeness: 0.79 }], scenes: [] };
    expect(at("Sofia").loras[0]).toMatchObject({ origin: "trained", words: ["sofiaazl woman"], strength: 0.7, why: expect.stringContaining("0.79") });
    // The color of her hair goes into the prompt, but isn't passed off as a trigger word.
    hair.set(11, "red hair");
    const [red] = at("Sofia").loras;
    expect([red.words, triggersOf(red)]).toEqual([["sofiaazl woman", "red hair"], ["sofiaazl woman"]]);
    expect(configure(at("Sofia"), NEW_PREFS, local.registry.list())!.prompt).toMatch(/^sofiaazl woman, red hair, A photorealistic/);
    hair.clear();
    // A training of the user's own pictures is offered, and only added when they say so.
    expect(at("Vera")).toBeUndefined();
    expect(women.view().candidates.find(({ sha256 }) => sha256 === other)).toMatchObject({ name: "Vera", trained: true, words: ["veraazl woman"] });
    expect(() => women.add({ sha256: other, name: "Vera", confirmed: false })).toThrow("adult");
    expect(women.add({ sha256: other, name: "Vera", confirmed: true })).toBe("training-vera");
    expect(women.add({ sha256: other, name: "Vera again", confirmed: true })).toBe("training-vera"); // once
    expect(at("Vera")).toMatchObject({ added: true, loras: [{ words: ["veraazl woman"] }] });
  });

  it("remember everything about each of them, also after a restart", async () => {
    const prefs = { ...NEW_PREFS, look: { ...AUTO_LOOK, clothing: "suit", location: "berlin" }, strength: 0.85, prompt: "my own words" };
    women.remember("civitai-11", prefs);
    women.favorite("civitai-11", true);
    women.look("civitai-11", prefs.look, true);
    women.look("civitai-11", prefs.look, true);
    women.rename("civitai-12", "  Lucía ");
    const id = await make("civitai-11");
    expect(jobs.get(id)).toMatchObject({ status: "completed", woman: { id: "civitai-11", look: { style: "beach" } } });
    await women.cover("civitai-11", id);
    await expect(women.cover("civitai-12", id)).rejects.toThrow("isn’t here"); // it shows someone else
    db.close();
    db = openDb(path.join(root, "data"));
    await previews.close();
    previews = new Previews({ db, folder: drive("Previews"), data: path.join(root, "data"), loras: () => local.loras.list(), civitai: civitai.url });
    jobs = new JobService({ db, storage: new ImageStorage(path.join(root, "data")), providers: {} });
    start();
    expect(at("Sofia")).toMatchObject({ favorite: true, prefs, looks: [prefs.look], images: 1, cover: expect.stringContaining("lora=") });
    expect(at("Lucía").id).toBe("civitai-12");
    expect(jobs.ofWoman("civitai-11", 10)).toMatchObject({ total: 1, jobs: [{ id }] });
    expect(jobs.ofWoman("civitai-12", 10).jobs).toEqual([]);
    expect(() => women.remember("civitai-99", prefs)).toThrow("isn’t in the studio");
  });

  it("get their published picture back after another one took its place", async () => {
    const [published, one] = [at("Sofia").cover, await make("civitai-11")];
    await women.cover("civitai-11", one);
    expect(at("Sofia")).toMatchObject({ cover: expect.stringContaining("lora="), earlier: [{ picture: published }] });
    const own = at("Sofia").cover;
    await women.restoreCover("civitai-11", at("Sofia").earlier[0].id);
    expect(at("Sofia").cover).toBe(published);
    expect(at("Sofia").earlier).toHaveLength(1);
    await women.restoreCover("civitai-11", at("Sofia").earlier[0].id);
    expect(at("Sofia").cover).toBe(own); // to the last byte
    expect(at("Sofia 2").earlier).toEqual([]);
  });

  it("take over what was set in a separate copy, once, without changing who is known", () => {
    women.rename("civitai-11", "Mine");
    const row = { id: "civitai-12", name: "From the copy", loras: null, words: null, favorite: 1, hidden: 0, prefs: JSON.stringify(NEW_PREFS), looks: null, added_at: 5 };
    const handover = path.join(root, "women.json");
    writeFileSync(handover, JSON.stringify([row, { ...row, id: "civitai-11", name: "Other" }]));
    const begin = () => new Women({ db, local, previews, training: { trained: () => trained, progress: () => null }, jobs, images: null, handover });
    expect(begin().view().women.map(({ name, favorite }) => [name, favorite])).toEqual([["From the copy", true], ["Mine", false]]);
    expect(existsSync(handover)).toBe(false);
    writeFileSync(handover, "broken");
    expect(begin().view().women).toHaveLength(2);
  });

  it("can be removed and brought back, and no file changes", () => {
    const before = readdirSync(drive()).sort();
    women.favorite("civitai-11", true);
    women.remove("civitai-11");
    expect(women.view().women.map(({ id }) => id)).toEqual(["civitai-12"]);
    const gone = women.view().candidates.find(({ removed }) => removed)!;
    expect(gone.removed).toBe("sofia");
    expect(women.add({ sha256: gone.sha256, name: "Sofia", confirmed: true })).toBe("civitai-11");
    expect(at("Sofia").favorite).toBe(true);
    expect(readdirSync(drive()).sort()).toEqual(before);
  });

  it("can be added from a LoRA file, sent in parts, and the same content is kept once", async () => {
    const bytes = readFileSync(fakeLora(path.join(root, "home/clara.safetensors"), "clara"));
    const stream = (part: Buffer) => new Response(new Uint8Array(part)).body;
    const upload = randomUUID();
    const send = (name: string, id: string, whole: Buffer) => women.receive(stream(whole), { name, upload: id, at: 0, last: true });
    expect(await women.receive(stream(bytes.subarray(0, 50)), { name: "../../clara.safetensors", upload, at: 0, last: false })).toBeNull();
    await expect(women.receive(stream(bytes), { name: "clara.safetensors", upload, at: 10, last: true })).rejects.toThrow("part of the file is missing");
    const sha256 = await women.receive(stream(bytes.subarray(50)), { name: "../../clara.safetensors", upload, at: 50, last: true });
    expect(existsSync(drive("Added/clara.safetensors"))).toBe(true);
    expect(await send("again.safetensors", randomUUID(), bytes)).toBe(sha256);
    expect(readdirSync(drive("Added"))).toEqual(["clara.safetensors"]);
    // Another file of the same name gets another one.
    await send("clara.safetensors", randomUUID(), readFileSync(fakeLora(path.join(root, "home/clara.safetensors"), "different")));
    expect(readdirSync(drive("Added")).sort()).toEqual(["clara (2).safetensors", "clara.safetensors"]);
    await expect(send("model.safetensors", randomUUID(), readFileSync(fakeCheckpoint(path.join(root, "home/model.safetensors"), TENSORS.sdxl)))).rejects.toThrow();
    await expect(send("notes.txt", randomUUID(), Buffer.from("x"))).rejects.toThrow(".safetensors");
    expect(readdirSync(drive()).filter((name) => name.startsWith("."))).toEqual([]);
    const id = women.add({ sha256, name: "Clara", words: "claraword, <lora:x:1>", confirmed: true });
    expect(id).toMatch(/^lora-/);
    expect(at("Clara").loras[0].words).toEqual(["claraword", "lora:x:1"]);
  });

  it("can be added from Civitai after a review, with the published words, strength and pictures", async () => {
    const offer = await women.lookUp("https://civitai.com/models/16");
    expect(offer).toMatchObject({ name: "Nuria", about: "24, from Spain", words: ["nuriaword"], strength: 0.8, problem: null, here: null, already: null, pictures: 1 });
    expect(civitai.downloads).toBe(0);
    await expect(women.addCivitai({ modelId: 16, name: "Nuria", confirmed: false })).rejects.toThrow("adult");
    expect(await women.addCivitai({ modelId: 16, name: "Nuria", confirmed: true })).toBe("civitai-16");
    for (let count = 0; count < 300 && !at("Nuria").loras.length; count++) await new Promise((resolve) => setTimeout(resolve, 10));
    await idle();
    expect(at("Nuria")).toMatchObject({ problem: null, gallery: { model: 16 }, loras: [{ words: ["nuriaword"], strength: 0.8, why: "Recommended on her page." }] });
    expect(await women.addCivitai({ modelId: 16, name: "Again", confirmed: true })).toBe("civitai-16");
    expect(civitai.downloads).toBe(1);
    expect((await women.lookUp("https://civitai.com/models/11")).already).toBe("civitai-11");
    expect((await women.lookUp("https://civitai.com/models/13")).problem).toMatch(/minor/);
    await expect(women.addCivitai({ modelId: 13, name: "x", confirmed: true })).rejects.toThrow(/minor/);
    await expect(women.lookUp("https://example.com/models/1")).rejects.toThrow("address");
  });

  it("say why one can't be photographed", async () => {
    fakeLora(drive("old.safetensors"), "old", LORA.sd1);
    await look();
    const { sha256 } = women.view().candidates.find(({ name }) => name === "Old")!;
    women.add({ sha256, name: "Olga", confirmed: true });
    expect(at("Olga").problem).toContain("Stable Diffusion 1.5");
    rmSync(drive("old.safetensors"));
    await look();
    expect(at("Olga")).toMatchObject({ loras: [], problem: expect.stringContaining("isn’t on this computer") });
  });
});
