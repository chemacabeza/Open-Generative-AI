import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildRequest, tools } from "@/lib/cloud/catalog/payloads";
import { startingValues, type CloudRequest } from "@/lib/cloud/tools";
import { importLibrary } from "../../desktop/library";
import { parseCloud, requestFor } from "@/lib/server/cloud";
import { openDb, type Db } from "@/lib/server/db";
import { JobService } from "@/lib/server/jobService";
import { inspectMedia } from "@/lib/server/media";
import { Presets } from "@/lib/server/presets";
import { createMuapiProvider, readBalance } from "@/lib/server/providers/muapi";
import { ImageStorage } from "@/lib/server/storage";
import { Uploads } from "@/lib/server/uploads";
import { parseCreateRequest } from "@/lib/server/validation";
import { FAKE_MP4, FAKE_PNG, FAKE_WAV, startFakeMuapi, TEST_KEY, type FakeMuapi } from "../support/fakeMuapi";

let root: string;
let uploads: Uploads;
const body = (bytes: Uint8Array) => new Blob([new Uint8Array(bytes)]).stream();

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "azulejo-cloud-"));
  uploads = new Uploads(root);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("the catalogue", () => {
  it("describes every model well enough to build a request from its own form", () => {
    expect(tools.length).toBeGreaterThan(600);
    expect(new Set(tools.map(({ id }) => id)).size).toBe(tools.length);
    for (const each of tools) {
      expect(each.endpoint, each.id).toMatch(/^[\w-][\w.-]*(\/[\w-][\w.-]*)*$/);
      expect(new Set([...each.fields, ...each.media].map(({ key }) => key)).size, each.id).toBe(each.fields.length + each.media.length);
      const values = startingValues(each);
      const media = Object.fromEntries(each.media.filter(({ required }) => required).map(({ key, max }) => [key, max > 1 ? ["https://x/1"] : "https://x/1"]));
      const { payload } = buildRequest(each.id, "a tile", values, media);
      for (const link of Object.keys(media)) expect(JSON.stringify(payload[link]), `${each.id} ${link}`).toContain("https://x/1");
      if (each.prompt.required) expect(JSON.stringify(payload), each.id).toContain("a tile");
    }
  });

  it("builds the documented requests", () => {
    expect(buildRequest("image/nano-banana", "a tile", { aspect_ratio: "4:3" }, {})).toEqual({ endpoint: "nano-banana", payload: { prompt: "a tile", aspect_ratio: "4:3" } });
    expect(buildRequest("edit/ai-image-upscaler", "", {}, { image_url: "https://x/a" })).toEqual({ endpoint: "ai-image-upscale", payload: { image_url: "https://x/a" } });
    expect(buildRequest("lipsync/sync-lipsync", "", {}, { video_url: "https://x/v", audio_url: "https://x/s" }).payload).toEqual({ video_url: "https://x/v", audio_url: "https://x/s" });
  });
});

describe("a cloud request", () => {
  const parse = (request: Partial<CloudRequest>, prompt = "a tile") => parseCloud({ values: {}, files: {}, ...request }, prompt, uploads);

  it("accepts only models, settings and values from the catalogue", () => {
    expect(parse({ tool: "image/nano-banana", values: { aspect_ratio: "1:1" } })).toEqual({ tool: "image/nano-banana", values: { aspect_ratio: "1:1" }, files: {} });
    expect(() => parse({ tool: "image/../../account" })).toThrow(/catalogue/);
    expect(() => parse({ tool: "image/nano-banana", values: { aspect_ratio: "7:1" } })).toThrow(/choices/);
    expect(() => parse({ tool: "image/nano-banana", values: { webhook: "https://x" } })).toThrow(/settings/);
    expect(() => parse({ tool: "image/nano-banana" }, "")).toThrow(/prompt/);
    const video = tools.find((each) => each.kind === "video" && each.fields.some(({ key, type, max }) => key === "duration" && type === "number" && max))!;
    expect(() => parse({ tool: video.id, values: { duration: 9999 } })).toThrow(/must be/);
  });

  it("takes only files that are here, of the right kind", async () => {
    const picture = await uploads.save(body(FAKE_PNG));
    const sound = await uploads.save(body(FAKE_WAV));
    const ask = (id: string) => parse({ tool: "edit/ai-image-upscaler", files: { image_url: [id] } }, "");
    expect(ask(picture.id).files).toEqual({ image_url: [picture.id] });
    expect(() => ask(sound.id)).toThrow(/wrong kind/);
    expect(() => ask(randomUUID())).toThrow(/isn't here/);
    expect(() => ask("../azulejo.db")).toThrow(/isn't here/);
    expect(() => parse({ tool: "edit/ai-image-upscaler" }, "")).toThrow(/Choose a file/);
    const links = new Map([[picture.id, "https://x/given"]]);
    expect(requestFor(ask(picture.id), "", links).payload).toEqual({ image_url: "https://x/given" });
  });

  it("needs MuAPI Cloud", () => {
    const request = { requestId: randomUUID(), mode: "local", model: "x", prompt: "x", cloud: { tool: "image/nano-banana" } };
    expect(() => parseCreateRequest(request, undefined, (value, prompt) => parseCloud(value, prompt, uploads))).toThrow(/MuAPI Cloud/);
  });
});

describe("chosen files", () => {
  it("knows them by their content", () => {
    expect([FAKE_PNG, FAKE_MP4, FAKE_WAV].map((bytes) => inspectMedia(bytes)?.ext)).toEqual(["png", "mp4", "wav"]);
    expect(inspectMedia(Buffer.from("<script>alert(1)</script>".repeat(20)))).toBeNull();
    expect(inspectMedia(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>".repeat(5)))).toBeNull();
  });

  it("refuses others and leaves nothing behind", async () => {
    await expect(uploads.save(body(Buffer.from("not a picture".repeat(20))))).rejects.toThrow(/isn't a picture/);
    expect(readdirSync(path.join(root, "uploads"))).toEqual([]);
  });

  it("deletes old ones that nothing uses", async () => {
    const [kept, old, fresh] = [await uploads.save(body(FAKE_PNG)), await uploads.save(body(FAKE_PNG)), await uploads.save(body(FAKE_PNG))];
    for (const { path: file } of [kept, old]) utimesSync(file, 1, 1);
    uploads.prune(new Set([kept.id]), Date.now());
    expect([kept, old, fresh].map(({ id }) => uploads.find(id) !== null)).toEqual([true, false, true]);
  });
});

describe("cloud jobs", () => {
  let muapi: FakeMuapi;
  let db: Db;
  let jobs: JobService;
  let now: number;
  const start = () => new JobService({ db, storage: new ImageStorage(root), uploads, providers: { live: createMuapiProvider(TEST_KEY, muapi.url, uploads) }, now: () => now });
  beforeEach(async () => {
    now = Date.now();
    muapi = await startFakeMuapi();
    db = openDb(root);
    jobs = start();
  });
  afterEach(async () => {
    db.close();
    await muapi.close();
  });
  const finish = async () => {
    now += 10_000;
    await jobs.tick();
  };
  const create = (cloud: CloudRequest, id: string = randomUUID(), media: "image" | "video" | "audio" = "video") => jobs.create(id, { mode: "live", model: cloud.tool, prompt: "waves", aspectRatio: "", cloud }, "A model", media);
  const animated = () => tools.find((each) => each.kind === "animate" && each.media.length === 1 && each.media[0].max === 1 && each.fields.every(({ required }) => !required))!;

  it("hands over the file, sends one request, and keeps the video", async () => {
    muapi.plan.files = ["/files/out.mp4"];
    const picture = await uploads.save(body(FAKE_PNG));
    const cloud = { tool: animated().id, values: {}, files: { [animated().media[0].key]: [picture.id] } };
    const { job, submission } = create(cloud);
    await submission;
    expect(muapi.seen.uploads).toEqual([{ type: "image/png", size: FAKE_PNG.length, name: "input.png", key: TEST_KEY }]);
    expect(muapi.seen.submissions).toHaveLength(1);
    expect(muapi.seen.submissions[0]).toMatchObject({ path: `/api/v1/${animated().endpoint}`, body: { prompt: "waves", [animated().media[0].key]: `${muapi.url}/given/1` } });
    await finish();
    expect(jobs.get(job.id)).toMatchObject({ status: "completed", media: "video", files: 1, width: null, cloud, modelName: "A model" });
    expect(readFileSync(jobs.image(job.id)!.path)).toEqual(FAKE_MP4);
    expect(muapi.seen.downloads.every(({ key }) => key === undefined)).toBe(true);
    // The same request again answers with the same job.
    expect(create(cloud, job.id).created).toBe(false);
    expect(muapi.seen.submissions).toHaveLength(1);
    expect(jobs.delete(job.id)).toBe(true);
    expect(uploads.find(picture.id)).toBeNull();
    expect(readdirSync(path.join(root, "images"))).toEqual([]);
  });

  it("starts nothing when a file can't be handed over", async () => {
    muapi.plan.upload = [413];
    const picture = await uploads.save(body(FAKE_PNG));
    const { job, submission } = create({ tool: animated().id, values: {}, files: { [animated().media[0].key]: [picture.id] } });
    await submission;
    expect(jobs.get(job.id)).toMatchObject({ status: "failed", message: expect.stringMatching(/nothing was started or charged: too big/) });
    expect(muapi.seen.submissions).toHaveLength(0);
  });

  it("keeps every file of a result", async () => {
    muapi.plan.files = ["/files/1.png", "/files/2.png", "/files/3.wav"];
    const { job, submission } = create({ tool: "image/nano-banana", values: {}, files: {} }, undefined, "image");
    await submission;
    await finish();
    expect(jobs.get(job.id)).toMatchObject({ status: "completed", files: 3, width: 8 });
    expect([0, 1, 2, 3, -1].map((part) => jobs.image(job.id, part)?.mime)).toEqual(["image/png", "image/png", "audio/wav", undefined, undefined]);
    jobs.delete(job.id);
    expect(readdirSync(path.join(root, "images"))).toEqual([]);
  });

  it("goes on after a restart without sending again", async () => {
    muapi.plan.check = ["processing", "completed"];
    const { job, submission } = create({ tool: "audio/suno-create-music", values: { style: "fado" }, files: {} }, undefined, "audio");
    await submission;
    await finish();
    muapi.plan.files = ["/files/song.wav"];
    jobs = start();
    jobs.recover();
    await finish();
    expect(jobs.get(job.id)).toMatchObject({ status: "completed", media: "audio" });
    expect(muapi.seen.submissions).toHaveLength(1);
  });

  it("never sends an uncertain request again", async () => {
    muapi.plan.submit = ["drop"];
    const { job, submission } = create({ tool: "image/nano-banana", values: {}, files: {} }, undefined, "image");
    await submission;
    for (let at = 0; at < 3; at++) await finish();
    expect(jobs.get(job.id)?.status).toBe("unconfirmed");
    expect(muapi.seen.submissions).toHaveLength(1);
  });

  it("moves to the desktop app with every file and what it was made from", async () => {
    muapi.plan.files = ["/files/1.mp4", "/files/2.png"];
    const picture = await uploads.save(body(FAKE_PNG));
    const { job, submission } = create({ tool: animated().id, values: {}, files: { [animated().media[0].key]: [picture.id] } });
    await submission;
    await finish();
    const target = path.join(root, "desktop/data");
    expect(await importLibrary(root, target)).toEqual({ entries: 1, images: 2 });
    expect(readdirSync(path.join(target, "images")).sort()).toEqual([`${job.id}-1.png`, `${job.id}.mp4`]);
    expect(new Uploads(target).find(picture.id)).toMatchObject({ mime: "image/png" });
  });

  it("reads what is left on the account", async () => expect(await readBalance(TEST_KEY, muapi.url)).toBe(42));
});

it("brings a version 3 library up to date, with every entry unchanged", () => {
  // Exactly the table that version 0.4 makes.
  const old = new Database(path.join(root, "azulejo.db"));
  old.exec(`CREATE TABLE jobs (id TEXT PRIMARY KEY, input_hash TEXT NOT NULL, mode TEXT NOT NULL, model TEXT NOT NULL, prompt TEXT NOT NULL, aspect_ratio TEXT NOT NULL, status TEXT NOT NULL, submissions INTEGER NOT NULL DEFAULT 0 CHECK (submissions <= 1), provider_job_id TEXT, message TEXT, can_recheck INTEGER NOT NULL DEFAULT 0, check_failures INTEGER NOT NULL DEFAULT 0, next_check_at INTEGER, tracking_since INTEGER NOT NULL, owner_pid INTEGER, image_file TEXT, image_mime TEXT, width INTEGER, height INTEGER, cost_credits REAL, created_at INTEGER NOT NULL, completed_at INTEGER, deleted_at INTEGER, settings TEXT, model_name TEXT, device TEXT, provenance TEXT);
    CREATE TABLE demo_jobs (provider_job_id TEXT PRIMARY KEY, request_id TEXT NOT NULL UNIQUE, prompt TEXT NOT NULL, aspect_ratio TEXT NOT NULL, created_at INTEGER NOT NULL, ready_at INTEGER NOT NULL); PRAGMA user_version = 3;`);
  const [done, waiting] = [randomUUID(), randomUUID()];
  const settings = { negativePrompt: "", steps: 20, guidance: 7, seed: 5, loras: [{ sha256: "a".repeat(64), name: "sofia", strength: 0.8, modelId: 1, versionId: 2, versionName: "V1" }] };
  old.prepare("INSERT INTO jobs (id, input_hash, mode, model, prompt, aspect_ratio, status, submissions, image_file, image_mime, width, height, tracking_since, created_at, settings, model_name) VALUES (?, 'h', 'local', 'm', 'a tile', '1:1', 'completed', 1, ?, 'image/png', 8, 6, 1, 1, ?, 'Base')").run(done, `${done}.png`, JSON.stringify(settings));
  old.prepare("INSERT INTO jobs (id, input_hash, mode, model, prompt, aspect_ratio, status, submissions, provider_job_id, next_check_at, tracking_since, created_at) VALUES (?, 'h', 'live', 'nano-banana', 'waiting', '1:1', 'processing', 1, 'req-1', 1, 1, 2)").run(waiting);
  const before = old.prepare("SELECT * FROM jobs ORDER BY created_at").all() as object[];
  old.close();
  const storage = new ImageStorage(root);
  writeFileSync(path.join(root, "images", `${done}.png`), FAKE_PNG);

  const db = openDb(root);
  const after = db.prepare("SELECT * FROM jobs ORDER BY created_at").all() as object[];
  expect(after).toEqual(before.map((row) => ({ ...row, cloud: null, woman: null, look: null, reference: null, regenerated: null, saved_at: null, outcome: null, media: "image", extra_files: null })));
  const jobs = new JobService({ db, storage, providers: {} });
  expect(jobs.get(done)).toMatchObject({ status: "completed", media: "image", files: 1, settings });
  expect(existsSync(jobs.image(done)!.path)).toBe(true);
  expect(jobs.get(waiting)).toMatchObject({ status: "processing", providerJobId: "req-1" });
  db.close();
  openDb(root).close(); // a second start changes nothing
});

it("saves presets by name, and keeps kinds apart", () => {
  const db = openDb(root);
  const presets = new Presets(db);
  const [saved] = presets.save("image", " Tiles ", { steps: 5 });
  expect(saved).toMatchObject({ name: "Tiles", value: { steps: 5 } });
  expect(() => presets.save("image", "tiles", {})).toThrow(/already/);
  expect(() => presets.save("image", "", {})).toThrow(/name/);
  expect(presets.list("cloud-video")).toEqual([]);
  expect(presets.remove("image", saved.id)).toEqual([]);
  db.close();
});
