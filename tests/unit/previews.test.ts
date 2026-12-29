import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { LocalLora } from "../../src/lib/models";
import { recommended } from "../../src/lib/server/training/civitaiImages";
import { openDb, type Db } from "../../src/lib/server/db";
import { Previews, SYNC_EVERY_MS, weightsOf } from "../../src/lib/server/previews/previews";
import { coverUrl } from "../../src/lib/previews";
import { encodePng } from "../../src/lib/server/png";
import { FakeCivitai } from "../support/fakeRemote";
import { fakeLora } from "../support/fakeLora";

const png = (tone: number) => encodePng(90, 120, new Uint8Array(90 * 120 * 3).fill(tone));
let root: string;
let civitai: FakeCivitai;
let previews: Previews;
let loras: LocalLora[];
let clock: number;
let db: Db;
let trained: { sha256: string; modelId: number | null }[];

const folder = () => path.join(root, "LoRAs/Previews");
const start = () => new Previews({ db, trained: () => trained, folder: folder(), data: path.join(root, "data"), loras: () => loras, civitai: civitai.url, now: () => clock });
const idle = async () => {
  for (let at = 0; at < 500; at++) {
    const { task, waiting } = previews.view();
    if (!task && waiting === 0) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("It never ended");
};
const lora = (sha256: string, file = "x.safetensors") => ({ sha256, name: "renamed", path: file, family: "sdxl", kind: "LoRA", size: 1, copies: [], words: [], preview: false, modified: 0 }) as LocalLora;
const model = (id: number) => previews.view().models.find((each) => each.id === id)!;

beforeEach(async () => {
  root = mkdtempSync(path.join(tmpdir(), "azulejo previews "));
  clock = Date.parse("2026-12-28T10:00:00Z");
  loras = [];
  trained = [];
  db = openDb(path.join(root, "data"));
  civitai = await new FakeCivitai().start();
  const file = (name: string) => readFileSync(fakeLora(path.join(root, `${name}.safetensors`), name));
  civitai.models = [
    { id: 11, name: "Sofia", description: "<p>A fictional woman. Recommended strength: 0.7 - 0.9.</p>", versions: [{ id: 111, name: "V1", words: ["sofia style"], files: [{ id: 1, bytes: file("sofia"), weights: await weightsOf(path.join(root, "sofia.safetensors")) }], images: [{ id: 501, bytes: png(1), prompt: "a woman by the sea" }, { id: 502, bytes: png(2) }, { id: 503, bytes: png(1) }, { id: 504, bytes: png(3), by: "visitor" }, { id: 505, bytes: png(4), level: 16 }] }] },
    { id: 12, name: "emma", versions: [{ id: 121, name: "V1", files: [{ id: 2, bytes: file("emma") }], images: [{ id: 601, bytes: png(5) }] }] },
    { id: 13, name: "Emma", versions: [{ id: 131, name: "V1", files: [{ id: 3, bytes: file("other") }], images: [{ id: 701, bytes: png(6) }] }] },
    { id: 14, name: "kid", description: "A girl, 15 years old", versions: [{ id: 141, name: "V1", files: [], images: [{ id: 801, bytes: png(7) }] }] },
    { id: 15, name: "stranger", author: "someone-else", versions: [{ id: 151, name: "V1", files: [], images: [{ id: 901, bytes: png(8) }] }] },
  ];
  previews = start();
});
afterEach(async () => {
  await previews.close();
  civitai.stop();
  db.close();
  rmSync(root, { recursive: true, force: true });
});

it("imports a creator's own pictures into a folder per model, each content once", async () => {
  expect(previews.view()).toMatchObject({ models: [], creator: "", task: null });
  expect(existsSync(folder())).toBe(false); // looking creates nothing
  previews.sync("maker");
  await idle();
  const state = previews.view();
  expect(state.problems).toEqual([]);
  expect(state.models.map(({ folder, images, here, blocked }) => [folder, images, here, blocked !== null])).toEqual([["emma-12", 1, 1, false], ["emma-13", 1, 1, false], ["kid", 0, 0, true], ["sofia", 3, 3, false]]);
  expect(model(11)).toMatchObject({ strength: 0.8, url: "https://civitai.com/models/11", versions: [{ id: 111, baseModel: "SDXL 1.0", words: ["sofia style"] }], cover: { id: 501 } });
  // The third has the same content as the first. The visitor's and the explicit one aren't here.
  expect(readdirSync(path.join(folder(), "sofia")).sort()).toEqual(["cover.png", "metadata.json", "preview-01.png", "preview-02.png"]);
  const { pictures } = previews.gallery(11);
  expect(pictures.map(({ id, sameAs, prompt }) => [id, sameAs !== null, prompt])).toEqual([[501, expect.any(Boolean), "a woman by the sea"], [502, false, null], [503, expect.any(Boolean), null]]);
  expect(pictures.filter(({ sameAs }) => sameAs !== null)).toHaveLength(1);
  expect(pictures[0].details).toEqual([["Sampler", "Euler a"], ["Steps", "30"]]);
  expect(existsSync(path.join(folder(), ".owner.json"))).toBe(false);
  expect(civitai.calls.every(({ authorization }) => authorization === undefined)).toBe(true);
});

it("finds the page of exactly one file by its checksum, and tells when there is none", async () => {
  const file = readFileSync(path.join(root, "sofia.safetensors"));
  const sha = createHash("sha256").update(file).digest("hex");
  loras = [lora(sha), lora("f".repeat(64))];
  previews.findOnline("f".repeat(64));
  await idle();
  expect(previews.view()).toMatchObject({ models: [], problems: [] });
  previews.findOnline(sha);
  await idle();
  expect(previews.view().matches[sha]).toMatchObject({ model: 11, by: "sha256" });
  expect(model(11).here).toBe(3);
  expect(() => previews.findOnline("0".repeat(64))).toThrow(/isn't on this computer/);
});

it("keeps a style by somebody else out of the photographs to describe", async () => {
  previews.sync("maker");
  await idle();
  const mine = previews.references().length;
  previews.addModel(15);
  await idle();
  expect(model(15).here).toBe(1);
  expect(previews.references()).toHaveLength(mine);
  expect(previews.creator).toBe("maker");
});

it("downloads only what is new the next time, also after a restart", async () => {
  previews.sync("maker");
  await idle();
  const before = civitai.storage.requests.length;
  previews = start();
  civitai.models[0].versions[0].images!.push({ id: 506, bytes: png(9) });
  previews.sync();
  await idle();
  expect(civitai.storage.requests.slice(before).map(({ path }) => path)).toEqual([expect.stringContaining("/506/width=90,optimized=true/")]);
  // One that was taken down there stays here.
  civitai.models[0].versions[0].images!.splice(1, 1);
  previews.refresh([11]);
  await idle();
  expect(previews.gallery(11).pictures.map(({ id }) => id).sort()).toEqual([501, 502, 503, 506]);
});

it("explains each picture that failed, and fetches only lost, failed and damaged ones again", async () => {
  civitai.models[0].versions[0].images = [{ id: 501, bytes: png(1) }, { id: 502, bytes: png(2) }];
  previews.sync("maker");
  await idle();
  const at = path.join(folder(), "sofia");
  const files = ["preview-01.png", "preview-02.png"].map((name) => path.join(at, name));
  const good = files.map((file) => readFileSync(file).toString("hex")).sort();
  rmSync(files[0]);
  const { size } = statSync(files[1]);
  writeFileSync(files[1], Buffer.alloc(size, 7)); // the same size, other content
  rmSync(path.join(folder(), "emma-12/preview-01.png"));
  civitai.behave(601, { page: true });
  previews.repair();
  await idle();
  expect(files.map((file) => readFileSync(file).toString("hex")).sort()).toEqual(good);
  expect(model(12)).toMatchObject({ here: 0, problems: 1, cover: null });
  expect(previews.gallery(12).pictures[0].problem).toMatch(/isn't a complete picture/);
  expect(previews.view().problems).toEqual([expect.stringMatching(/^emma: 1 picture couldn't/)]);
  civitai.behave(601, {});
  previews.downloadAll([12]);
  await idle();
  expect(model(12)).toMatchObject({ here: 1, problems: 0 });
});

it("recognizes LoRAs by their content, never by their names", async () => {
  const sofia = path.join(root, "sofia.safetensors");
  const sha = createHash("sha256").update(readFileSync(sofia)).digest("hex");
  previews.sync("maker");
  await idle();
  loras = [lora(sha), { ...lora("f".repeat(64), fakeLora(path.join(root, "own/emma.safetensors"), "my own")), name: "emma" }];
  expect(previews.view().matches).toEqual({ [sha]: { model: 11, version: 111, by: "sha256" } });
  // The same weights with other notes in the file.
  const bytes = readFileSync(sofia);
  const length = Number(bytes.readBigUInt64LE());
  const header = Buffer.from(JSON.stringify({ ...JSON.parse(bytes.toString("utf8", 8, 8 + length)), __metadata__: { note: "changed" } }));
  const size = Buffer.alloc(8);
  size.writeBigUInt64LE(BigInt(header.length));
  const other = path.join(root, "own/noted.safetensors");
  writeFileSync(other, Buffer.concat([size, header, bytes.subarray(8 + length)]));
  loras = [lora("e".repeat(64), other)];
  previews.view();
  await expect.poll(() => previews.view().matches).toEqual({ ["e".repeat(64)]: { model: 11, version: 111, by: "weights" } });
});

it("changes the cover without copying it, and keeps that choice", async () => {
  previews.sync("maker");
  await idle();
  expect(() => previews.setCover(11, 999)).toThrow(/isn't on this computer/);
  previews.setCover(11, 502);
  const [cover, picture] = ["cover.png", path.basename(previews.file(11, 502))].map((name) => statSync(path.join(folder(), "sofia", name)));
  expect(cover.ino).toBe(picture.ino);
  previews.refresh([11]);
  await idle();
  expect(model(11).cover?.id).toBe(502);
});

it("gives two people different covers when one photograph was published for both", async () => {
  const both = png(9);
  civitai.models[1].versions[0].images = [{ id: 601, bytes: both }, { id: 602, bytes: png(5) }];
  civitai.models[2].versions[0].images = [{ id: 701, bytes: both }, { id: 702, bytes: png(6) }];
  await previews.close();
  previews = new Previews({ db, trained: () => trained, folder: folder(), data: path.join(root, "data"), loras: () => loras, civitai: civitai.url, now: () => clock, best: ([first]) => first ?? null });
  previews.sync("maker");
  await idle();
  expect([model(12).cover?.id, model(13).cover?.id]).toEqual([602, 702]);
  previews.setCover(13, 701); // the user may still choose it
  expect(model(13).cover?.id).toBe(701);
});

it("recognizes that photograph when it was stored anew for the second person", async () => {
  civitai.models[1].versions[0].images = [{ id: 601, bytes: png(7) }, { id: 602, bytes: png(5) }];
  civitai.models[2].versions[0].images = [{ id: 701, bytes: png(8) }, { id: 702, bytes: png(6) }];
  await previews.close();
  const same = [png(7), png(8)].map((bytes) => createHash("sha256").update(bytes).digest("hex"));
  previews = new Previews({ db, trained: () => trained, folder: folder(), data: path.join(root, "data"), loras: () => loras, civitai: civitai.url, now: () => clock, best: ([first]) => first ?? null, print: (sha256) => (same.includes(sha256) ? "a1" : null) });
  previews.sync("maker");
  await idle();
  expect([model(12).cover?.id, model(13).cover?.id]).toEqual([602, 702]);
});

it("synchronizes once a day by itself, and lets only one copy of the app write", async () => {
  previews.tick();
  expect(previews.view().task).toBeNull(); // nobody chose a creator
  previews.sync("maker");
  await idle();
  const calls = civitai.calls.length;
  clock += SYNC_EVERY_MS - 1;
  previews.tick();
  expect(civitai.calls).toHaveLength(calls);
  clock += 2;
  previews.setAuto(false);
  previews.tick();
  expect(previews.view().task).toBeNull();
  previews.setAuto(true);
  previews.tick();
  expect(previews.view().task).not.toBeNull();
  const other = start();
  expect(() => other.sync("maker")).toThrow(/Another Open Generative AI/);
  expect(other.view().models).toHaveLength(4);
  await idle();
});

it("can be stopped, and stays inside its folder", async () => {
  previews.sync("maker");
  previews.cancel();
  await idle();
  expect(previews.view().syncedAt).toBeNull();
  previews.sync("maker");
  await idle();
  const file = path.join(folder(), "sofia/metadata.json");
  const saved = JSON.parse(readFileSync(file, "utf8"));
  mkdirSync(path.join(root, "secret"));
  writeFileSync(path.join(root, "secret/x.png"), png(1));
  writeFileSync(file, JSON.stringify({ ...saved, images: saved.images.map((image: object) => ({ ...image, file: "../../../secret/x.png" })) }, null, 1));
  expect(() => previews.file(11, 501)).toThrow(/isn't on this computer/);
});

it("reads a recommended strength from the description only when it's there", () => {
  expect(recommended("Recommended weight 0.6 to 0.8.")).toBe(0.7);
  expect(recommended("Use a LoRA strength of 1.0")).toBe(1);
  expect(recommended("Her strength is 1.85 meters of height")).toBe(null);
  expect(recommended("A strong woman, 28 years old. Weight: 65 kg")).toBe(null);
});

it("keeps the user's own cover through a synchronization and a restart, and restores the original", async () => {
  previews.sync("maker");
  await idle();
  const published = createHash("sha256").update(civitai.models[0].versions[0].files[0].bytes).digest("hex");
  const other = "ab".repeat(32);
  loras = [lora(published), lora(other)];
  const mine = path.join(root, "mine.bin");
  writeFileSync(mine, png(77));
  for (const sha256 of [published, other]) previews.setOwnCover(sha256, mine);
  expect(() => previews.setOwnCover("cd".repeat(32), mine)).toThrow(/isn't on this computer/);
  expect(() => previews.setOwnCover("../x", mine)).toThrow(/isn't on this computer/);
  writeFileSync(path.join(root, "text"), "not a picture");
  expect(() => previews.setOwnCover(other, path.join(root, "text"))).toThrow(/PNG, JPEG or WebP/);
  const stored = previews.view().covers;
  expect(Object.keys(stored).sort()).toEqual([published, other].sort());
  expect(previews.view().matches[other]).toBeUndefined(); // a cover doesn't make it someone's published LoRA

  previews = start();
  previews.sync();
  await idle();
  expect(previews.view().covers).toEqual(stored);
  expect(readFileSync(previews.coverFile(other))).toEqual(png(77));

  // Another picture takes its place, and choosing a published one ends it.
  writeFileSync(mine, png(78));
  previews.setOwnCover(other, mine);
  expect(previews.view().covers[other]).not.toBe(stored[other]);
  expect(readdirSync(path.join(folder(), "_covers"))).toHaveLength(2);
  previews.setCover(11, 502, published);
  expect(Object.keys(previews.view().covers)).toEqual([other]);
  expect(model(11)).toMatchObject({ cover: { id: 502 }, changed: true });
  previews.restoreCover(published, 11);
  previews.restoreCover(other);
  expect(model(11)).toMatchObject({ cover: { id: 501 }, changed: false });
  expect(previews.view().covers).toEqual({});
  expect(() => previews.coverFile(other)).toThrow();
  expect(existsSync(mine)).toBe(true);
  expect(previews.gallery(11).here).toBe(3);
});

/** A LoRA whose weights point where its person's do, with some of its own training in them. */
function learned(file: string, person: number, training: number) {
  const random = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const [rank, wide, tall] = [4, 2048, 64];
  const tensors: Record<string, object> = {};
  const parts: Buffer[] = [];
  let at = 0;
  for (let layer = 0; layer < 16; layer++) {
    for (const [half, count, shape] of [["down", rank * wide, [rank, wide]], ["up", tall * rank, [tall, rank]]] as const) {
      const [hers, own] = [random(person * 100 + layer + 1), random(training * 7919 + layer * 31 + count)];
      const bytes = Buffer.from(new Float32Array(count).map(() => hers() + 0.6 * own()).buffer);
      tensors[`lora_unet_input_blocks_4_1_transformer_blocks_${layer}_attn2_to_k.lora_${half}.weight`] = { dtype: "F32", shape, data_offsets: [at, (at += bytes.length)] };
      parts.push(bytes);
    }
  }
  const header = Buffer.from(JSON.stringify(tensors));
  const size = Buffer.alloc(8);
  size.writeBigUInt64LE(BigInt(header.length));
  const all = Buffer.concat([size, header, ...parts]);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, all);
  return { file, bytes: all, sha: createHash("sha256").update(all).digest("hex") };
}

it("finds whom other LoRAs show by their training and their weights, never by their names, and asks when it isn't clear", async () => {
  const made = (name: string, person: number, training: number) => learned(path.join(root, `made/${name}.safetensors`), person, training);
  const [sofia, emma, again, stranger, own] = [made("sofia", 1, 1), made("emma", 2, 2), made("emma_lora", 1, 3), made("sofia_lora", 9, 4), made("sofia_sdxl_v1", 5, 5)];
  civitai.models![0].versions[0].files![0] = { id: 1, bytes: sofia.bytes };
  civitai.models![1].versions[0].files![0] = { id: 2, bytes: emma.bytes };
  loras = [sofia, emma, again, stranger, own].map(({ sha, file }) => ({ ...lora(sha, file), name: path.basename(file) }));
  trained = [{ sha256: own.sha, modelId: 12 }];
  previews.sync("maker");
  await idle();
  const kin = () => previews.view().kin;
  await expect.poll(() => (kin(), previews.view().comparing || Object.keys(kin()).length < 2), { timeout: 5000 }).toBe(false);
  // Its name says Emma, and its weights say Sofia. The stranger is called Sofia, and is nobody known.
  expect(kin()).toEqual({ [again.sha]: { model: 11, by: "likeness" }, [own.sha]: { model: 12, by: "training" } });
  expect(coverUrl({ sha256: again.sha, preview: false }, previews.view())).toMatch(/model=11&image=501/);
  expect(coverUrl({ sha256: stranger.sha, preview: false }, previews.view())).toBeNull();

  // What the user says counts, and stays after a restart, another synchronization and another comparison.
  previews.link(stranger.sha, 13);
  previews.link(again.sha, null);
  expect(() => previews.link(sofia.sha, 12)).toThrow(/published file itself/);
  expect(() => previews.link("0".repeat(64), 12)).toThrow(/isn't on this computer/);
  expect(() => previews.link(stranger.sha, 14)).toThrow();
  await previews.close();
  trained = []; // the dataset is gone, and what it told is remembered
  previews = start();
  previews.sync();
  await idle();
  previews.matchAgain();
  await expect.poll(() => previews.view().comparing).toBe(false);
  expect(kin()).toEqual({ [stranger.sha]: { model: 13, by: "chosen" }, [own.sha]: { model: 12, by: "training" } });
  expect(db.prepare("SELECT count(*) AS n FROM lora_people WHERE by = 'sha256'").get()).toEqual({ n: 2 });
});
