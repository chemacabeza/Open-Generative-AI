import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { tools } from "@/lib/cloud/catalog/payloads";
import { startingValues } from "@/lib/cloud/tools";
import { localModelInfo, type LocalModel } from "@/lib/models";
import { NEW_PROFILE, type Profile } from "@/lib/profile";
import { cloudPrompt, cloudRequestOf, cloudToolsFor, HAIRSTYLES, missing, MODE_NAMES, MODES, NEGATIVE, POSITIVE, prepare, readRegenerated, requestOf, slotOf, startWith, type Before, type Regeneration } from "@/lib/regenerate";
import { parseCloud } from "@/lib/server/cloud";
import { openDb, type Db } from "@/lib/server/db";
import { JobService } from "@/lib/server/jobService";
import { ImageStorage } from "@/lib/server/storage";
import { Uploads } from "@/lib/server/uploads";
import { parseCreateRequest } from "@/lib/server/validation";
import { Women } from "@/lib/server/women/women";
import { AUTO_LOOK, NEW_PREFS, type WomanLora } from "@/lib/women";

const model = (name: string, more: Partial<LocalModel> = {}): LocalModel => ({ id: `id-${name}`, name, path: `/${name}`, family: "sdxl", variant: "standard", size: 1, sha256: null, source: null, available: true, ...more });
const MODELS = [model("sd_xl_base_1.0"), model("RealVisXL_V5.0_fp16"), model("RealVisXL_Lightning", { variant: "lightning" }), model("flux1-dev", { family: "flux", variant: "flux-dev" })];
const lora: WomanLora = { sha256: "a".repeat(64), name: "sofia", family: "sdxl", origin: "trained", strength: 0.7, why: "", words: ["sofiaazl woman", "red hair"], hair: "red hair" };
const sofia = { id: "civitai-1", loras: [lora], profile: null };
const profile: Profile = { ...NEW_PROFILE, nationalities: ["ES"], country: "ES", city: "Seville", age: 34, height: 170, traits: { ...NEW_PROFILE.traits, eyes: "green", hair: "black", length: "long", hairstyle: "wavy" }, roll: 3 };
const vera = { id: "created-11111111-1111-4111-8111-111111111111", loras: [], profile };
const before: Before = { look: AUTO_LOOK, scene: null, ratio: "896:1152" };
const of = (woman: typeof sofia | typeof vera, mode: Regeneration["mode"], more: Partial<Regeneration> = {}, known = before) => { const form = { ...startWith(mode, known), ...more }; return { form, ...prepare(woman, form, known, MODELS, [])! }; };
const picture = { original: randomUUID(), picture: randomUUID(), width: 896, height: 1152, job: null };

describe("regenerating", () => {
  it("begins with the agreed prompts, her LoRA, its strength and her trigger words, in every mode", () => {
    for (const mode of MODE_NAMES) {
      const { form, setup, prompt, settings } = of(sofia, mode, mode === "custom" ? { change: "reading a book" } : {});
      expect([form.positive, form.negative]).toEqual([POSITIVE, NEGATIVE]);
      expect(missing(form), mode).toBeNull();
      expect(prompt).toMatch(/^sofiaazl woman, Professional photorealistic [^,]*(?:photograph|portrait)[^,]*(?:, [^,]*:1\.\d+\))? of an adult woman/);
      expect(prompt).not.toContain("the selected");
      for (const each of ["consistent facial identity", "high-resolution image"]) expect(prompt).toContain(each);
      expect(settings.negativePrompt).toMatch(/^Different identity, .*underage/);
      expect(settings.loras).toMatchObject([{ sha256: lora.sha256, strength: 0.7 }]);
      expect(setup.model.name).toBe("RealVisXL_V5.0_fp16");
      expect(settings.face!.prompt).toMatch(/^sofiaazl woman, A photorealistic close-up portrait of an adult woman/);
    }
    expect(missing(startWith("custom", before))).toContain("should change");
    expect(missing({ ...startWith("portrait", before), positive: " " })).toContain("positive");
  });

  it("keeps the skin color and the finer points of somebody invented, in every mode", () => {
    const her = { ...vera, profile: { ...profile, traits: { ...profile.traits, skin: "dark-brown" }, details: { ...profile.details, freckles: "many", undertone: "cool" } } } as typeof vera;
    for (const mode of MODE_NAMES.filter((each) => each !== "improve")) for (const begin of [true, false]) {
      const { prompt, settings } = of(her, mode, { begin, ...(mode === "custom" && { change: "reading a book" }) });
      expect(prompt, mode).toContain("(dark brown skin:1.3)");
      expect(prompt).toContain("green eyes");
      expect(prompt).toContain(`(a dark-skinned woman:1.4), (dark brown skin:1.3), (a 34-year-old ${begin ? "Spanish woman from Seville, Spain" : "woman"}:0.2)`);
      if (begin || /half-body|full-body/.test(prompt)) continue; // the photograph shows the rest, and nobody sees freckles from there
      expect(prompt).toContain("many freckles across the face");
      expect(prompt).toContain("cool rosy undertone");
      if (settings.face) expect(settings.face.prompt).toContain("(dark brown skin:1.3)");
    }
  });

  it("paints a face from a photograph with her own colors, and not with what goes with a country", () => {
    const her = { ...vera, profile: { ...profile, nationalities: ["NG"], country: "NG", city: "Enugu", traits: { ...profile.traits, skin: "light", hair: "blonde", eyes: "blue" }, accessories: ["glasses"] } } as typeof vera;
    for (const mode of MODE_NAMES) {
      const { form, prompt, settings } = of(her, mode, { face: true, ...(mode === "custom" && { change: "reading a book" }) });
      expect(form.face).toBe(true);
      expect(settings.face!.prompt, mode).toMatch(/^A photorealistic close-up portrait of \(a fair-skinned woman:1\.25\), \(light skin:1\.2\), .*hair.*blue eyes/);
      expect(settings.face!.prompt).not.toContain("Nigeria");
      for (const each of ["dark skin", "brown eyes"]) expect(settings.face!.negative).toContain(each);
      expect(prompt).toMatch(/\(light skin:1\.2\), \(a 34-year-old [^()]*:0\.2\), with /); // her glasses stay as well
      for (const text of [prompt, settings.face!.prompt]) expect(text).toMatch(/with [^,]*glasses/);
    }
  });

  it("avoids what a nationality would bring with the same weights, whole and once", () => {
    for (const [skin, nationality, avoid] of [["fair", "NG", "(a dark-skinned woman:1.5)"], ["deep", "JP", "(pale skin:1.4)"], ["olive", "SE", "(dark skin:1.3)"]]) {
      const her = { ...vera, profile: { ...profile, nationalities: [nationality], country: nationality, city: "", traits: { ...profile.traits, skin, eyes: "amber" } } } as typeof vera;
      for (const mode of MODE_NAMES) for (const face of [true, false]) {
        const { settings } = of(her, mode, { face, ...(mode === "custom" && { change: "reading a book" }) });
        for (const text of [settings.negativePrompt!, ...(settings.face ? [settings.face.negative] : [])]) {
          const phrases = text.replace(/\.$/, "").split(", ");
          for (const each of phrases) expect(each, text).toMatch(/^(?:[^():]+|\([^():]+:[\d.]+\))$/);
          expect(new Set(phrases.map((each) => each.toLowerCase())).size).toBe(phrases.length);
        }
        expect((settings.face?.negative ?? settings.negativePrompt!).split(/, |\.$/), mode).toEqual(expect.arrayContaining([avoid, "(green eyes:1.3)"]));
      }
      const flux = prepare(her, startWith("improve", before), before, MODELS.filter(({ family }) => family === "flux"), [])!;
      expect(flux.setup.model.family).toBe("flux");
      for (const text of [flux.prompt, flux.settings.negativePrompt ?? ""]) expect(text).not.toMatch(/-skinned woman:|skin:1|eyes:1/);
    }
  });

  it("cuts long lists at a comma, and never what says that she is an adult", () => {
    const her = { ...vera, profile: { ...profile, traits: { ...profile.traits, skin: "fair", eyes: "amber" } } } as typeof vera;
    for (let length = 1700; length <= 2000; length += 10) for (const mode of ["portrait", "full-body", "outfit"] as const) for (const face of [true, false]) {
      const negative = Array.from({ length: 200 }, (_, at) => `thing ${at} ${"x".repeat(at % 5)}`).join(", ").slice(0, length);
      const { settings } = of(her, mode, { negative, face });
      for (const text of [settings.negativePrompt!, settings.face!.negative]) {
        expect(text.length).toBeLessThanOrEqual(2000);
        for (const each of text.replace(/\.$/, "").split(", ")) expect(each, `${length} ${mode}`).toMatch(/^(?:[^():]+|\([^():]+:[\d.]+\))$/);
        for (const each of ["child", "teenager", "underage"]) expect(text.split(/, |\.$/)).toContain(each);
      }
      expect(() => parseCreateRequest({ requestId: randomUUID(), mode: "local", model: "m", prompt: "p", aspectRatio: "2:3", settings }, () => ({ id: "m", label: "x", mode: "local", ratios: ["2:3"], variant: "standard", family: "sdxl" }))).not.toThrow();
    }
  });

  it("doesn't fight other eyes or another skin that the user asks for, and only those", () => {
    const her = { ...vera, profile: { ...profile, traits: { ...profile.traits, skin: "fair", eyes: "amber" } } } as typeof vera;
    for (const [change, eyes, skin] of [["with a deep tan and green eyes", false, false], ["with a deep tan", true, false], ["with bright green eyes", false, true], ["brown-eyed, dark brown skin", false, false], ["light brown eyes", false, true], ["eyes of bright green", false, true], ["much darker skin", true, false], ["sun-kissed skin", true, false], ["tanned, on a beach", true, false], ["a dark-skinned woman with a hat", true, false],
      ...["in a tan coat, her eyes closed", "reading a book", "warm light on skin", "soft light in eyes", "in a light tan and white dress", "in a tan and black coat", "a dark-skinned man beside her", "holding her green-eyed cat"].map((each) => [each, true, true] as const)] as const) for (const face of [true, false]) {
      const { settings } = of(her, "custom", { change, begin: false, face });
      for (const text of [settings.negativePrompt!, settings.face!.negative]) {
        expect([text.includes("(green eyes:1.3)"), text.includes("(tanned skin:1.4)")], change).toEqual([eyes, skin]);
        expect(text).toContain("plastic skin");
      }
    }
  });

  it("changes what the mode is for, in front of everything that stays", () => {
    expect(of(sofia, "pose", { choice: "sitting" }).prompt).toContain("(sitting on a chair, her knees and lap visible:1.35)");
    expect(of(sofia, "pose", { change: "leaning against a wall" }).prompt).toContain("(leaning against a wall:1.35)");
    expect(of(sofia, "outfit", { choice: "suit" }).prompt).toContain("(tailored business suit:1.35)");
    expect(of(sofia, "environment", { choice: "paris" }).prompt).toContain("Paris boulevard");
    expect(of(sofia, "full-body").prompt).toContain("(full-body photograph from head to toe, wide shot:1.35) of an adult woman, long legs and shoes");
    expect(of(sofia, "full-body").prompt).not.toContain("detailed eyes"); // her face gets those in its own pass
    expect(of(sofia, "full-body").settings.negativePrompt).toContain("cropped feet");
    expect(of(sofia, "custom", { change: "in a red <lora:x:1> coat" }).prompt).toContain("(in a red coat:1.3)"); // no commands for the engine
    // What isn't known about the photograph isn't made up, and what is known stays.
    expect(of(sofia, "pose").prompt).not.toContain("clothing");
    // Not saying what she wears must not undress her. The user's own words count more.
    for (const mode of ["portrait", "full-body", "pose", "environment"] as const) expect(of(sofia, mode)).toMatchObject({ prompt: expect.stringMatching(/\(fully clothed:1\.2\)|elegant casual clothing/), settings: { negativePrompt: expect.stringContaining("nude, naked, topless") } });
    expect(of(sofia, "outfit").settings.negativePrompt).toContain("topless");
    expect(of(sofia, "hairstyle", { denoise: 0.5 }).prompt).not.toContain("clothed"); // the photograph still shows it
    expect(of(sofia, "improve").settings.negativePrompt).not.toContain("nude"); // the same photograph, whatever it shows
    expect(of(sofia, "custom", { change: "artistic nude", denoise: 0.9 })).toMatchObject({ prompt: expect.not.stringContaining("clothed"), settings: { negativePrompt: expect.not.stringContaining("topless") } });
    expect(of(sofia, "pose", {}, { ...before, look: { ...AUTO_LOOK, clothing: "suit" } }).prompt).toContain("tailored business suit");
    expect(startWith("outfit", { ...before, look: { ...AUTO_LOOK, clothing: "suit" } }).choice).not.toBe("suit");
  });

  it("doesn't describe what is replaced, when it is known what the photograph shows", () => {
    const bar: Before = { ...before, scene: { clothing: "wearing red dress", pose: "standing at a bar, holding a glass", expression: "soft smile", location: "in a bar", background: "background of bottles", lighting: "warm light" } };
    const book = of(sofia, "custom", { change: "reading a book in a library, wearing a green sweater" }, bar).prompt;
    expect(book).not.toMatch(/red dress|at a bar|in a bar|bottles/);
    expect(book).toContain("soft smile");
    const laughing = of(sofia, "custom", { change: "laughing" }, bar);
    expect(laughing.prompt).toMatch(/red dress.*in a bar/);
    expect(laughing.prompt).not.toContain("soft smile");
    expect(laughing).toMatchObject({ same: false, settings: { face: { prompt: expect.stringContaining("(laughing:1.2)") } } });
    expect(of(vera, "custom", { change: "laughing" }, bar).same).toBe(true); // without a LoRA, only the photograph shows who she is
    expect(of(sofia, "custom", { change: "in a red coat" }, bar).prompt).toContain("in a bar"); // that isn't a place
    const beach = of(sofia, "environment", { choice: "beach" }, bar);
    expect(beach.prompt).toContain("red dress");
    expect(beach.prompt).not.toMatch(/bar|bottles|warm light/);
    expect([beach.form.begin, of(sofia, "environment").form.begin, of(sofia, "outfit", {}, bar).form.begin]).toEqual([false, true, true]);
    expect(of(sofia, "outfit", {}, bar).prompt).not.toContain("red dress");
  });

  it("gives her other hair in her own color, and leaves the rest of her as it is", () => {
    const bun = of(sofia, "hairstyle", { choice: "bun" });
    expect(bun.prompt).toContain("(red hair in an elegant bun, all hair tied up, bare neck:1.3)");
    expect(bun.settings.face!.prompt).toContain("(red hair in an elegant bun, all hair tied up, bare neck:1.3)");
    expect(of(sofia, "hairstyle", { change: "short platinum blonde hair" }).prompt).not.toContain("red hair");
    const bob = of(vera, "hairstyle", { choice: "bob" });
    for (const text of [bob.prompt, bob.settings.face!.prompt]) expect(text).toMatch(/short chin-length bob-cut.*black hair/);
    expect(bob.prompt).toContain("green eyes");
    expect(bob.prompt).not.toMatch(/long wavy/);
    expect(bob.settings.negativePrompt).toContain("long hair");
    const own = of(vera, "hairstyle", { change: "two pink braids" });
    for (const text of [own.prompt, own.settings.face!.prompt]) expect(text).toMatch(/two pink braids(?!.*wavy)/);
    // A picture with other hair is still a picture of her.
    expect(bob.settings.face!.who).toBe(of(vera, "improve").settings.face!.who);
    expect(profile.traits.length).toBe("long");
    for (const key of Object.keys(HAIRSTYLES)) expect(of(sofia, "hairstyle", { choice: key }).prompt).toContain("red hair");
  });

  it("asks a model only for what it can do", () => {
    const flux = { ...sofia, loras: [{ ...lora, family: "flux" as const }] };
    const there = of(flux as typeof sofia, "outfit");
    expect(there.can).toEqual({ begin: false, face: false });
    const input = requestOf(flux, there.form, before, there, picture, randomUUID());
    expect(input.settings).not.toHaveProperty("edit");
    expect(input.settings).not.toHaveProperty("face");
    expect(there.settings.negativePrompt).toBe("");
    expect(there.prompt).not.toMatch(/:1\.\d/);
    expect(of(sofia, "improve", { model: "id-RealVisXL_Lightning" })).toMatchObject({ can: { begin: true, face: false }, settings: { steps: 8, guidance: 1, negativePrompt: "" } });
    expect(of(sofia, "improve", { strength: 0.9, steps: 44, guidance: 5, seed: 7, ratio: "1:1" })).toMatchObject({ setup: { ratio: "1:1" }, settings: { steps: 44, guidance: 5, seed: 7, loras: [{ strength: 0.9 }] } });
    expect(of(sofia, "improve").setup.ratio).toBe("3:4"); // the shape of the photograph
  });

  it("makes a request that the server takes as it is", () => {
    for (const woman of [sofia, vera]) for (const mode of MODE_NAMES) {
      const ready = of(woman, mode, { change: mode === "custom" ? "smiling" : "" });
      const batch = randomUUID();
      const input = requestOf(woman, ready.form, before, ready, picture, batch);
      const parsed = parseCreateRequest({ requestId: randomUUID(), ...input }, () => localModelInfo(ready.setup.model)).input;
      expect(parsed).toEqual(JSON.parse(JSON.stringify(input)));
      expect(parsed.woman!.regenerated).toEqual({ mode, batch, original: picture.original, job: null });
      expect(Boolean(parsed.settings!.edit)).toBe(MODES[mode].begin);
      expect(parsed.settings!.face!.from).toBe(ready.same ? picture.original : undefined);
    }
    expect(readRegenerated({ mode: "nope", batch: randomUUID(), original: randomUUID() })).toBeNull();
    expect(readRegenerated({ mode: "pose", batch: "../x", original: randomUUID() })).toBeNull();
    const good = of(sofia, "pose");
    const input = requestOf(sofia, good.form, before, good, picture, randomUUID());
    expect(() => parseCreateRequest({ requestId: randomUUID(), ...input, woman: { ...input.woman, regenerated: { mode: "pose" } } }, () => localModelInfo(good.setup.model))).toThrow("photograph to regenerate");
  });
});

let root: string, db: Db, jobs: JobService, uploads: Uploads, women: Women;
const png = (width: number, height: number, color: string) => sharp({ create: { width, height, channels: 3, background: color } }).png().toBuffer();
let next: Buffer;
beforeEach(async () => {
  root = mkdtempSync(path.join(tmpdir(), "azulejo regenerate "));
  db = openDb(root);
  uploads = new Uploads(root);
  next = await png(832, 1216, "#a86");
  jobs = new JobService({ db, uploads, storage: new ImageStorage(root), providers: { local: { submit: async () => ({ providerJobId: randomUUID() }), check: async () => ({ state: "completed", load: async () => next }) } } });
  women = new Women({ db, jobs, uploads, images: null, previews: { view: () => ({ matches: {}, models: [], covers: {}, kin: {} }), people: () => new Map() }, training: { trained: () => [], progress: () => null }, local: { loras: { list: () => [], checking: 0 }, registry: { list: () => MODELS }, downloads: { view: () => [] } } } as never);
  await women.saveProfile({ id: vera.id, name: "Vera", profile, prefs: NEW_PREFS });
});
afterEach(() => (db.close(), rmSync(root, { recursive: true, force: true })));
const make = async (color: string, more: object = {}) => {
  next = await png(832, 1216, color);
  const { job, submission } = jobs.create(randomUUID(), { mode: "local", model: "m", prompt: "p", aspectRatio: "2:3", woman: { id: vera.id, look: AUTO_LOOK }, ...more });
  await submission;
  await new Promise((resolve) => setTimeout(resolve, 520));
  await jobs.tick();
  return job.id;
};
const her = () => women.view().women[0];

describe("on MuAPI", () => {
  it("only offers models that can work with one photograph", () => {
    const fit = cloudToolsFor(tools, "outfit");
    expect(fit.length).toBeGreaterThan(40);
    expect(fit.map(({ id }) => id)).toContain("edit/nano-banana-edit");
    for (const tool of fit) expect([slotOf(tool)!.type, tool.output, tool.prompt.shown]).toEqual(["image", "image", true]);
    expect(fit.some(({ id }) => /swap|mask|eraser|layer/.test(id))).toBe(false);
    expect(cloudToolsFor(tools, "improve").some(({ id }) => id === "edit/ai-skin-enhancer")).toBe(true);
  });

  it("asks in sentences without trigger words, and the server takes every request", async () => {
    const { original } = await women.original({ id: vera.id }).catch(async () => (await make("#123"), women.original({ id: vera.id })));
    for (const mode of MODE_NAMES) for (const tool of cloudToolsFor(tools, mode)) {
      const form = { ...startWith(mode, before), change: mode === "custom" ? "she laughs" : "" };
      const input = cloudRequestOf(sofia, form, before, tool, startingValues(tool), { ...picture, original }, randomUUID());
      const parsed = parseCreateRequest({ requestId: randomUUID(), ...input }, undefined, (value, prompt) => parseCloud(value, prompt, uploads)).input;
      expect(parsed.woman).toEqual(input.woman);
      expect(Object.values(parsed.cloud!.files)).toEqual([[original]]);
      expect(parsed.prompt).not.toMatch(/sofiaazl|:1\.\d|the selected/);
      if (tool.prompt.shown) expect(parsed.prompt).toContain("Keep her face");
    }
    const nano = tools.find(({ id }) => id === "edit/nano-banana-edit")!;
    expect(cloudPrompt({ ...startWith("outfit", before), change: "a green coat" }, nano)).toMatch(/^Dress the woman in this photograph in a green coat\..*Avoid: Different identity/);
    // Nothing else of her is ever sent there.
    const plain = cloudRequestOf(sofia, startWith("improve", before), before, nano, startingValues(nano), { ...picture, original }, randomUUID());
    expect(() => parseCreateRequest({ requestId: randomUUID(), ...plain, woman: { id: sofia.id, look: AUTO_LOOK } }, undefined, (value, prompt) => parseCloud(value, prompt, uploads))).toThrow("on this computer");
  });
});

describe("the photograph that is regenerated", () => {
  it("is copied once, whatever happens to it, and fitted to the model", async () => {
    await expect(women.original({ id: vera.id })).rejects.toThrow("no photograph yet");
    const first = await make("#a86");
    const [one, two] = [await women.original({ id: vera.id }), await women.original({ id: vera.id, job: first })];
    expect(one).toEqual({ original: two.original, picture: two.original, width: 832, height: 1216, job: first });
    expect(readFileSync(uploads.find(one.original)!.path)).toEqual(readFileSync(jobs.image(first)!.path));
    const fitted = await women.original({ id: vera.id, job: first, model: MODELS[1].id, ratio: "1:1" });
    expect(uploads.find(fitted.picture)).toMatchObject({ width: 1024, height: 1024 });
    expect(fitted.original).toBe(one.original);
    expect(readdirSync(path.join(root, "uploads"))).toHaveLength(2);
    await expect(women.original({ id: vera.id, job: first, model: "gone", ratio: "1:1" })).rejects.toThrow("model isn’t here");
    await expect(women.original({ id: vera.id, job: randomUUID() })).rejects.toThrow("isn’t here");

    // It stays with what was made from it, also when the original is deleted, and goes with the last of them.
    const regenerated = { mode: "pose" as const, batch: randomUUID(), original: one.original, job: first };
    const again = await make("#335", { woman: { id: vera.id, look: AUTO_LOOK, regenerated } });
    expect(jobs.get(again)!.woman!.regenerated).toEqual(regenerated);
    jobs.delete(first);
    uploads.prune(new Set([one.original]), Date.now() + 1e9);
    jobs.recover();
    expect((await women.original({ id: vera.id, of: again })).original).toBe(one.original);
    await expect(women.original({ id: vera.id, of: first })).rejects.toThrow();
    jobs.delete(again);
    expect(uploads.find(one.original)).toBeNull();
  });

  it("gives its face to the new one, and counts as used", async () => {
    const kept = uploads.keep(await png(64, 64, "#fff"));
    const settings = { negativePrompt: "", steps: 20, guidance: 7, seed: 1, face: { prompt: "f", negative: "", who: "", seed: null, keep: false, from: kept.id } };
    await make("#111", { settings, woman: { id: vera.id, look: AUTO_LOOK, regenerated: { mode: "portrait", batch: randomUUID(), original: kept.id, job: null } } });
    const old = statSync(kept.path).mtimeMs;
    expect(old).toBeGreaterThan(0);
    jobs.recover();
    expect(existsSync(kept.path)).toBe(true);
  });
});

describe("her profile picture", () => {
  it("is replaced without losing the one before, back and forth, also after a restart", async () => {
    const [first, second] = [await make("#a00"), await make("#0a0")];
    expect(her()).toMatchObject({ portrait: { job: first }, earlier: [] });
    await women.cover(vera.id, second);
    expect(her()).toMatchObject({ portrait: { job: second }, earlier: [{ picture: expect.stringContaining("version=") }] });
    await women.cover(vera.id, second); // twice is once
    expect(her().earlier).toHaveLength(1);
    const kept = women.photo(vera.id)!;

    db.close();
    db = openDb(root);
    jobs = new JobService({ db, uploads, storage: new ImageStorage(root), providers: {} });
    women = new Women({ ...(women as unknown as { options: object }).options, db, jobs } as never);
    const [{ id }] = her().earlier;
    const color = async (bytes: Buffer) => (await sharp(bytes).stats()).channels.map(({ mean }) => Math.round(mean / 100));
    expect(await color(women.earlier(vera.id, id)!.bytes)).toEqual([2, 0, 0]);
    jobs.delete(first); // the picture itself may be gone
    await women.restoreCover(vera.id, id);
    expect(await color(women.photo(vera.id)!)).toEqual([2, 0, 0]);
    expect(her().earlier).toHaveLength(1);
    await women.restoreCover(vera.id, her().earlier[0].id);
    expect(women.photo(vera.id)).toEqual(kept);
    expect(her().portrait!.job).toBe(second);
    await expect(women.restoreCover(vera.id, 999)).rejects.toThrow("isn’t here");
    await expect(women.restoreCover(vera.id, "1 OR 1")).rejects.toThrow("isn’t here");
  });

  it("isn’t the same as her gallery, which only marks what is liked", async () => {
    const id = await make("#a00");
    expect(jobs.get(id)!.saved).toBe(false);
    women.gallery(vera.id, id, true);
    expect(jobs.ofWoman(vera.id, 5).jobs[0].saved).toBe(true);
    women.gallery(vera.id, id, false);
    expect(jobs.get(id)!.saved).toBe(false);
    expect(() => women.gallery(vera.id, randomUUID(), true)).toThrow("isn’t here");
  });
});
