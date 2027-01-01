import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JobInput, JobView } from "@/lib/jobs";
import { encodePng } from "@/lib/server/png";
import { LocalAi } from "@/lib/server/local/localAi";
import { checkConfig, judge, STRENGTHS, Training } from "@/lib/server/training/training";
import { DEFAULT_CONFIG, planSteps, type TrainerGpu } from "@/lib/training";
import { fakeCheckpoint, TENSORS } from "../support/fakeCheckpoint";
import { fakeTrainer } from "../support/fakeTrainer";

const png = (shade: number) => encodePng(64, 64, new Uint8Array(64 * 64 * 3).fill(shade));
const GPU: TrainerGpu = { name: "NVIDIA Test", busy: 1, usedMb: 100, totalMb: 16_000, temperature: 40 };

let root: string;
let folder: string;
let loras: string;
let base: string;
let gpu: TrainerGpu | null;
let trainer: ReturnType<typeof fakeTrainer>;
let training: Training;
let made: Map<string, JobInput>;
let server: Server;
let asked: string[];

const start = (more: object = {}) => {
  const local = new LocalAi(path.join(root, "data"), path.join(root, "engine"), { home: root, loraFolder: loras, modelFolder: path.join(root, "models") });
  const next = new Training({ folder, scripts: path.join(root, "scripts"), loraFolder: loras, base, local, civitai: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, gpu: async () => gpu, ...more });
  next.connect({
    create: (id, input) => made.set(id, input),
    get: (id) => (made.has(id) ? ({ id, status: "completed" } as JobView) : null),
    image: () => ({ path: "/tmp/x.png" }),
  });
  return next;
};
/** Moves on like the server's timer, until something is true. */
const until = async (what: () => unknown, limit = 200) => {
  for (let at = 0; at < limit; at++) {
    await training.tick();
    if (await what()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`It never happened: ${what}, ${JSON.stringify((await training.view()).jobs.map(({ status, message }) => [status, message]))} ${(await training.view()).problems}`);
};
const idle = () => until(async () => (await training.view()).task === null);
const job = async (at = 0) => (await training.view()).jobs[at];

const page = (id: number, name: string, more: object = {}) => ({
  id, name, type: "LORA", creator: { username: "maker" }, poi: false, minor: false, description: `<p>A fictional woman, 25 years old.</p>`,
  modelVersions: [{ id: id * 10, name: "V1", baseModel: "SDXL 1.0", trainedWords: [], images: [1, 2, 3, 4].map((at) => ({ id: id * 100 + at, url: `http://${"HOST"}/pictures/${id * 100 + at}.jpeg`, type: "image", nsfwLevel: at === 4 ? 16 : 1 })) }],
  ...more,
});

beforeEach(async () => {
  root = mkdtempSync(path.join(tmpdir(), "azulejo training "));
  folder = path.join(root, "drive/LoRA-Training");
  loras = path.join(root, "drive/LoRAs");
  for (const each of [folder, loras, path.join(root, "engine"), path.join(root, "scripts")]) mkdirSync(each, { recursive: true });
  writeFileSync(path.join(root, "engine/sd-cli"), "#!/bin/sh\nprintf 'CPU\\tTest CPU\\n'\n", { mode: 0o755 });
  base = fakeCheckpoint(path.join(root, "models/base.safetensors"), TENSORS.sdxl);
  gpu = GPU;
  made = new Map();
  asked = [];
  trainer = fakeTrainer(folder, { stepMs: 10 });
  const models = [page(1, "Sofia"), page(2, "Emma"), page(3, "emma"), page(4, "Star", { poi: true }), page(5, "Kid", { description: "A girl, 15 years old" }), page(6, "Other", { creator: { username: "someone" } })];
  server = createServer((request, response) => {
    const url = new URL(request.url!, `http://${request.headers.host}`);
    asked.push(url.pathname);
    const json = (body: unknown) => response.end(JSON.stringify(body).replaceAll("HOST", request.headers.host!));
    if (url.pathname === "/api/v1/models") {
      const at = Number(url.searchParams.get("cursor") ?? 0);
      return json({ items: models.slice(at, at + 2), metadata: at + 2 < models.length ? { nextCursor: at + 2 } : {} });
    }
    if (url.pathname === "/api/v1/images") {
      const model = Number(url.searchParams.get("modelVersionId")) / 10;
      // Someone else posted the third.
      return json({ items: [1, 2, 3, 4].map((at) => ({ id: model * 100 + at, username: at === 3 ? "visitor" : "maker" })), metadata: {} });
    }
    const id = /^\/pictures\/(\d+)\.jpeg$/.exec(url.pathname)?.[1];
    return id ? response.end(png(Number(id) % 250)) : response.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  training = start();
});
afterEach(async () => {
  await training.close();
  server.close();
  rmSync(root, { recursive: true, force: true });
});

/** An approved dataset of local pictures. */
const dataset = async (name: string, count = 3) => {
  const id = training.createLocal(name, "woman", true);
  for (let at = 0; at < count; at++) training.addLocalImage(id, png(at + 10 * name.length));
  training.prepare([id]);
  training.describePictures([id]);
  await idle();
  training.approve([id], true);
  return id;
};

describe("importing from Civitai", () => {
  it("follows every page, and refuses real people, minors and other people's models", async () => {
    training.discover("maker");
    await idle();
    const { found, creator } = await training.view();
    expect(creator).toBe("maker");
    expect(found.map(({ dataset, images, blocked }) => [dataset, images, blocked !== null])).toEqual([["sofia", 3, false], ["emma-2", 3, false], ["emma-3", 3, false], ["star", 3, true], ["kid", 3, true]]);
    expect(() => training.importModels([4], true)).toThrow(/real person/);
    expect(() => training.importModels([5], true)).toThrow(/minor/);
    expect(() => training.importModels([1], undefined)).toThrow(/Confirm/);
    expect(asked.some((each) => each.startsWith("/pictures"))).toBe(false);
  });

  it("keeps only the creator's own pictures, once, with where they came from", async () => {
    training.discover("maker");
    await idle();
    training.importModels([1, 2], true);
    await idle();
    await until(async () => (await training.view()).datasets.length === 2);
    await idle();
    expect(readdirSync(path.join(folder, "sofia/original")).sort()).toEqual(["101.png", "102.png"]);
    const saved = training.store.read("sofia");
    expect(saved.source).toMatchObject({ kind: "civitai", modelId: 1, versionIds: [10], url: "https://civitai.com/models/1" });
    expect(saved.images[0]).toMatchObject({ file: "101.png", imageId: 101, versionId: 10, url: expect.stringContaining("/pictures/101.jpeg"), sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
    const before = asked.filter((each) => each.startsWith("/pictures")).length;
    training.importModels([1], true);
    await idle();
    expect(asked.filter((each) => each.startsWith("/pictures")).length).toBe(before);
  });
});

describe("datasets", () => {
  it("need preparing, captions and approval, in that order", async () => {
    const id = training.createLocal("Blue Tile", "tile", true);
    expect(id).toBe("blue-tile");
    training.addLocalImage(id, png(1));
    training.addLocalImage(id, png(1)); // the same file again
    training.addLocalImage(id, png(2));
    expect(() => training.addLocalImage(id, Buffer.from("no picture"))).toThrow(/complete/);
    expect(() => training.approve([id], true)).toThrow(/prepare/);
    training.prepare([id]);
    await idle();
    expect(() => training.approve([id], true)).toThrow(/captions/);
    training.describePictures([id]);
    await idle();
    expect(() => training.train([id])).toThrow(/approve/);
    training.approve([id], true);
    expect((await training.view()).datasets[0]).toMatchObject({ images: 2, captions: 2, approved: true, plan: { steps: 1000, epochs: 10 } });
    // Any change asks again, and a new trigger word reaches the captions.
    training.update(id, { trigger: "zulu" });
    expect(training.images(id)[0].caption).toBe("zulu tile, smiling");
    expect((await training.view()).datasets[0].approved).toBe(false);
    // Automatic captions leave alone what the user wrote.
    const [first, second] = training.images(id);
    training.update(id, { processed: first.processed, caption: "zulu tile, my own words" });
    training.describePictures([id]);
    await idle();
    expect(training.images(id).map(({ caption }) => caption)).toEqual(["zulu tile, my own words", second.caption]);
  });

  it("never leave their folder", async () => {
    const id = await dataset("blue");
    for (const bad of ["../x", "", "a/b", 5, null]) expect(() => training.store.read(bad)).toThrow(/doesn't exist/);
    for (const bad of ["../dataset.json", "original/../dataset.json", "dataset.json", "processed/../../x.png", "/etc/passwd"]) expect(training.store.picture(id, bad)).toBeNull();
    expect(training.store.picture(id, "processed/001.png")).toContain("001.png");
    expect(() => training.createLocal("blue", "tile", true)).toThrow(/already/);
  });

  it("follow their size, within limits", () => {
    expect(planSteps(14, DEFAULT_CONFIG)).toEqual({ epochs: 10, repeats: 12, steps: 1680 });
    expect(planSteps(3, DEFAULT_CONFIG).steps).toBeLessThan(1100);
    expect(planSteps(200, DEFAULT_CONFIG).steps).toBeLessThanOrEqual(2400);
    expect(checkConfig(DEFAULT_CONFIG)).toEqual(DEFAULT_CONFIG);
    for (const bad of [{ rank: 0 }, { learningRate: 1 }, { resolution: 999 }, { seed: 1.5 }, { batch: "1" }]) expect(() => checkConfig({ ...DEFAULT_CONFIG, ...bad })).toThrow();
  });
});

describe("training", () => {
  it("trains, installs under a new name, and tests at every strength", async () => {
    writeFileSync(path.join(loras, "sofia_sdxl_v1.safetensors"), "something of the user's");
    const id = await dataset("sofia");
    training.train([id]);
    training.train([id]); // a second click
    expect((await training.view()).jobs).toHaveLength(1);
    await until(async () => (await job()).status === "done");
    const done = await job();
    expect(done).toMatchObject({ name: "sofia_sdxl_v2", step: done.steps, output: { file: "sofia_sdxl_v2.safetensors" }, verdict: { good: true }, peakMb: 9000 });
    expect(readFileSync(path.join(loras, "sofia_sdxl_v1.safetensors"), "utf8")).toBe("something of the user's");
    expect(readFileSync(done.output!.path)).toEqual(readFileSync(path.join(trainer.engine, "trained.safetensors")));
    expect(done.comparison).toHaveLength(12);
    const inputs = [...made.values()];
    expect(new Set(inputs.map(({ settings }) => settings!.seed))).toEqual(new Set([42]));
    expect(inputs.slice(0, 4).map(({ settings }) => settings!.loras?.map(({ strength, sha256 }) => [strength, sha256 === done.output!.sha256]))).toEqual([[], [[0.4, true]], [[0.7, true]], [[1, true]]]);
    expect(readdirSync(loras).filter((name) => name.endsWith(".part"))).toEqual([]);

    const call = readFileSync(path.join(trainer.engine, "calls"), "utf8").trim().split("\n").map((line) => JSON.parse(line) as { args: string[]; env: string[] }).find(({ args }) => args[0].endsWith("run.py"))!;
    const text = call.args.join(" ");
    for (const wanted of ["sdxl_train_network.py", "--network_dim 16", "--network_alpha 16", "--learning_rate 0.0001", "--mixed_precision bf16", "--optimizer_type AdamW8bit", "--gradient_checkpointing", "--cache_latents", "--seed 42", "--save_model_as safetensors", `--pretrained_model_name_or_path ${base}`]) expect(text).toContain(wanted);
    expect(call.env.filter((name) => /KEY|TOKEN|SECRET/.test(name))).toEqual([]);
    const toml = readFileSync(path.join(folder, id, "output", done.id, "dataset.toml"), "utf8");
    expect(toml).toMatch(/resolution = 1024[\s\S]*batch_size = 1[\s\S]*enable_bucket = true/);
  });

  it("runs one at a time, and goes on after a failure that keeps its log", async () => {
    const ids = [await dataset("anna"), await dataset("berta")];
    trainer.set({ stepMs: 10, crashAt: 200 });
    training.train(ids);
    await until(async () => (await job(0)).status === "failed");
    expect(await job(0)).toMatchObject({ message: expect.stringMatching(/ran out of memory/), resumable: true });
    expect(training.log((await job(0)).id)).toContain("OutOfMemoryError");
    trainer.set({ stepMs: 10 });
    await until(async () => (await job(1)).status !== "waiting");
    await until(async () => ["done", "failed"].includes((await job(1)).status));
    expect(existsSync(path.join(folder, "anna/original"))).toBe(true);
    training.resume((await job(0)).id);
    await until(async () => (await job(0)).status === "done");
    expect(readFileSync(path.join(trainer.engine, "calls"), "utf8")).toContain('"--resume"');
  });

  it("pauses, gives the card back to images, and goes on", async () => {
    trainer.set({ stepMs: 60 });
    training.train([await dataset("carla")]);
    await until(async () => (await job()).status === "training");
    expect(training.usesCard()).toBe(true);
    training.pause((await job()).id);
    await until(async () => (await job()).status === "paused");
    expect(training.usesCard()).toBe(false);
    training.resume((await job()).id);
    await until(async () => (await job()).status === "done");
  });

  it("takes the graphics card from Fooocus before it starts or goes on, and leaves it in a pause", async () => {
    let fooocus = true;
    let held = false;
    const card = { take: async (_who: string, waiting?: (message: string) => unknown) => (fooocus ? (waiting?.("Waiting for Fooocus"), false) : (held = true)), leave: () => void (held = false) };
    await training.close();
    training = start({ card });
    trainer.set({ stepMs: 60 });
    const preparing = dataset("ella"); // the pictures are described on the card too
    await vi.waitFor(async () => expect((await training.view()).task?.label).toContain("Waiting for Fooocus"), 5000);
    fooocus = false;
    const id = await preparing;
    expect(held).toBe(false);
    fooocus = true;
    training.train([id]);
    await until(async () => (await job()).message === "Waiting for Fooocus");
    expect(await job()).toMatchObject({ status: "waiting" });
    expect(training.usesCard()).toBe(false);
    fooocus = false;
    await until(async () => (await job()).status === "training");
    expect(held).toBe(true);
    training.pause((await job()).id);
    await until(async () => (await job()).status === "paused" && !held);
    fooocus = true;
    training.resume((await job()).id);
    await until(async () => (await job()).message === "Waiting for Fooocus");
    expect((await job()).status).toBe("resuming");
    fooocus = false;
    await until(async () => (await job()).status === "training");
    expect(held).toBe(true);
    await until(async () => (await job()).status === "done");
    expect(held).toBe(false);
  });

  it("never keeps the card for a training that was canceled, or asks in vain after an error", async () => {
    let answer: "yes" | "later" | "error" = "yes";
    let arrives = () => {};
    const users = new Set<string>();
    const card = {
      take: async (who: string) => {
        if (answer === "error") throw new Error("no answer");
        if (answer === "later") await new Promise<void>((resolve) => (arrives = resolve));
        users.add(who);
        return true;
      },
      leave: (who: string) => void users.delete(who),
    };
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await training.close();
    training = start({ card });
    trainer.set({ stepMs: 60 });
    training.train([await dataset("gina")]);
    await until(async () => (await job()).status === "training");
    expect(users.size).toBe(1);
    training.pause((await job()).id);
    await until(async () => (await job()).status === "paused" && users.size === 0);
    // While it is paused, the service has no room for anything else.
    training.describePictures(["gina"]);
    training.update("gina", { trigger: "other" });
    training.describePictures(["gina"]);
    await vi.waitFor(async () => expect((await training.view()).problems.join()).toContain("The graphics card is training"));
    answer = "error";
    training.resume((await job()).id);
    await until(() => log.mock.calls.some(([text]) => String(text).includes("couldn't go on")));
    expect((await job()).status).toBe("resuming"); // and it tries again
    answer = "later";
    arrives = () => {};
    const asked = arrives;
    await until(() => arrives !== asked);
    training.cancel((await job()).id);
    arrives();
    await until(async () => (await job()).status === "canceled");
    expect(users.size).toBe(0);
    answer = "yes";
    training.resume((await job()).id);
    await until(async () => (await job()).status === "done");
    expect(users.size).toBe(0);
    log.mockRestore();
  });

  it("keeps its folder while it waits for Fooocus, and stops waiting when it is canceled or closed", async () => {
    const waiting = new Map<string, (taken: boolean) => void>();
    const card = {
      take: (who: string) => (who.startsWith("training") ? new Promise<boolean>((resolve) => waiting.set(who, resolve)) : Promise.resolve(true)),
      leave: (who: string) => (waiting.get(who)?.(false), void waiting.delete(who)),
    };
    await training.close();
    training = start({ card });
    const id = await dataset("ida");
    const owner = () => (JSON.parse(readFileSync(path.join(training.store.studio, "owner.json"), "utf8")) as { at: number }).at;
    training.train([id]);
    const asking = training.tick();
    await vi.waitFor(() => expect(waiting.size).toBe(1));
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 6000);
    const before = owner();
    await training.tick(); // the first look still waits, and another app would take the folder after 15 seconds
    expect(owner()).toBe(Date.now());
    expect(owner()).toBeGreaterThan(before);
    clock.mockRestore();
    training.cancel((await job()).id);
    await asking;
    expect(waiting.size).toBe(0);
    expect((await job()).status).toBe("canceled");

    training.train([id]);
    const again = training.tick();
    await vi.waitFor(() => expect(waiting.size).toBe(1));
    await training.close();
    await again;
    expect(waiting.size).toBe(0);
  });

  it("stays canceled when that happens in the moment before it starts", async () => {
    let answer: ((gpu: TrainerGpu | null) => void) | null = null;
    let slow = false;
    await training.close();
    training = start({ gpu: () => (slow ? ((slow = false), new Promise<TrainerGpu | null>((resolve) => (answer = resolve))) : Promise.resolve(gpu)) });
    training.train([await dataset("kate")]);
    slow = true;
    const starting = training.tick();
    await vi.waitFor(() => expect(answer).not.toBeNull());
    training.cancel((await job()).id);
    answer!(null); // no card could be read
    await starting;
    expect(await job()).toMatchObject({ status: "canceled", message: null });
  });

  it("has the card only once when it goes on right after a pause", async () => {
    const users = new Set<string>();
    await training.close();
    training = start({ card: { take: async (who: string) => (users.add(who), true), leave: (who: string) => void users.delete(who) } });
    trainer.set({ stepMs: 60 });
    training.train([await dataset("jane")]);
    await until(async () => (await job()).status === "training");
    training.pause((await job()).id);
    await until(async () => (await job()).status === "paused");
    expect(users.size).toBe(1); // the next look gives it back
    training.resume((await job()).id);
    await until(async () => (await job()).status === "training");
    expect(users.size).toBe(1);
    await until(async () => (await job()).status === "done");
    expect(users.size).toBe(0);
  });

  it("describes pictures only while nothing else of the studio uses the card", async () => {
    let video = false;
    let begins = true;
    const users = new Set<string>();
    await training.close();
    training = start({ video: () => video, card: { take: async (who: string) => (users.add(who), begins && (video = true), !(begins = false)), leave: (who: string) => void users.delete(who) } }); // a video begins in that moment
    const preparing = dataset("hedy");
    await vi.waitFor(async () => expect((await training.view()).task?.label).toContain("Waiting for a local video to finish."), 5000);
    expect(training.usesCard()).toBe(false);
    expect(users.size).toBe(0);
    video = false;
    await vi.waitFor(() => expect(training.usesCard()).toBe(true), { timeout: 5000, interval: 2 }); // pictures and videos wait for it
    await preparing;
    expect(training.usesCard()).toBe(false);
  });

  it("waits for a video, also for one that began while it asked for the card", async () => {
    let video = false;
    let begins = true;
    await training.close();
    training = start({ video: () => video, card: { take: async (who: string) => { if (who.startsWith("training") && begins) { video = true; begins = false; } return true; }, leave: () => undefined } });
    const id = await dataset("fran");
    video = true;
    training.train([id]);
    await until(async () => (await job()).message === "Waiting for a local video to finish.");
    expect(begins).toBe(true);
    video = false;
    await until(() => !begins);
    expect(await job()).toMatchObject({ status: "waiting", message: "Waiting for a local video to finish." });
    video = false;
    await until(async () => (await job()).status === "done");
  });

  it("cancels with a saved state, and survives a restart of the app", async () => {
    trainer.set({ stepMs: 60 });
    training.train([await dataset("dora")]);
    await until(async () => (await job()).status === "training" && (await job()).step > 0);
    await training.close();
    expect((await job()).status).toBe("interrupted");
    training = start();
    expect(await job()).toMatchObject({ status: "interrupted", resumable: true });
    training.resume((await job()).id);
    await until(async () => (await job()).status === "training");
    training.cancel((await job()).id);
    await until(async () => (await job()).status === "canceled");
    expect(readdirSync(loras)).toEqual([]);
    // The trainer counts from 0 after every start. The place where it was still is known, also the second time.
    const { step } = await job();
    expect(step).toBeGreaterThan(100);
    training.resume((await job()).id);
    await until(async () => (await job()).status === "done");
    expect((await job()).step).toBe((await job()).steps);
    const starts = readFileSync(path.join(trainer.engine, "calls"), "utf8").trim().split("\n").map((line) => (JSON.parse(line) as { args: string[] }).args).filter((args) => args.includes("--initial_step")).map((args) => Number(args[args.indexOf("--initial_step") + 1]));
    expect(starts).toHaveLength(2);
    expect(starts[1]).toBe(step);
    expect(starts[1]).toBeGreaterThan(starts[0]);
  });

  it("never trains without an NVIDIA card, and waits for memory", async () => {
    const id = await dataset("elsa");
    gpu = { ...GPU, usedMb: 9000 };
    training.train([id]);
    await until(async () => (await job()).message?.includes("Waiting for 11 GB"));
    gpu = null;
    await until(async () => (await job()).status === "failed");
    expect((await job()).message).toMatch(/never moves to the processor/);
    expect(readFileSync(path.join(trainer.engine, "calls"), "utf8")).not.toContain("run.py");
  });

  it("lets only one copy of the app work in the folder", async () => {
    trainer.set({ stepMs: 100 });
    training.train([await dataset("frida")]);
    await until(async () => (await job()).status === "training");
    const other = start();
    expect(() => other.createLocal("x1", "tile", true)).toThrow(/Another Open Generative AI/);
    expect((await other.view()).jobs).toHaveLength(1);
    await other.close();
  });
});

it("judges only what was measured", () => {
  const rows = (likeness: number[], changed: number[]) => ["face", "scene", "other"].flatMap((prompt) => STRENGTHS.map((strength, at) => ({ prompt, strength, likeness: likeness[at], changed: changed[at], job: randomUUID(), status: "completed" })));
  expect(judge(rows([0.1, 0.3, 0.6, 0.7], [0, 10, 20, 30]), 0.8)).toMatchObject({ good: true });
  expect(judge(rows([0.1, 0.1, 0.12, 0.15], [0, 10, 20, 30]), 0.8)).toMatchObject({ good: false });
  expect(judge(rows([0.5, 0.5, 0.5, 0.5], [0, 0.2, 0.3, 0.4]), 0.8).text).toMatch(/hardly change/);
  expect(judge(rows([0.1, 0.4, 0.6, 0.7], [0, 30, 50, 60]), 0.8).text).toMatch(/overtraining/);
});

describe("the training service of the Docker version", () => {
  const launch = async () => {
    const socket = path.join(root, "run.sock");
    const service = spawn(process.execPath, ["docker/trainer.cjs"], { env: { PATH: process.env.PATH, AZULEJO_TRAINER_SOCKET: socket, AZULEJO_TRAINING_FOLDER: folder, AZULEJO_TRAINING_SCRIPTS: path.join(root, "scripts") } as unknown as NodeJS.ProcessEnv, stdio: "ignore" });
    for (let at = 0; at < 100 && !existsSync(`${socket}.alive`); at++) await new Promise((resolve) => setTimeout(resolve, 50));
    return { service, options: { service: { socket, client: path.resolve("docker/trainer-client.cjs") } } };
  };

  it("prepares, trains, pauses and stops through its socket, and says when it isn't there", async () => {
    const { service, options } = await launch();
    try {
      await training.close();
      training = start(options);
      expect((await training.view()).engine).toEqual({ state: "ready", message: null });
      const id = await dataset("Vera");
      training.train([id]);
      await until(async () => (await job()).status === "done", 600);
      const calls = readFileSync(path.join(trainer.engine, "calls"), "utf8").trim().split("\n").map((line) => JSON.parse(line) as { args: string[]; env: string[] });
      expect(calls.some(({ args }) => args[0].endsWith("run.py"))).toBe(true);
      expect(calls.every(({ env }) => env.every((name) => !/KEY|TOKEN|SOCKET/.test(name)))).toBe(true);

      // A service that dies takes the training with it, and that is said.
      trainer.set({ stepMs: 60 });
      training.train([id]);
      await until(async () => (await job(1)).status === "training");
      service.kill("SIGKILL");
      await until(async () => (await job(1)).status === "failed");
      expect((await job(1)).message).toContain("The training service isn't running");
    } finally {
      service.kill("SIGKILL");
    }
  });
});
