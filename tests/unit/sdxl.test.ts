import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SdxlWorker } from "../../src/lib/server/hub/sdxl";
import { SDXL } from "../../src/lib/server/hub/sdxl-local.cjs";
import { LocalAi } from "../../src/lib/server/local/localAi";
import { fakeCheckpoint, TENSORS } from "../support/fakeCheckpoint";
import { FakeHub } from "../support/fakeRemote";
import { publishedSdxl, sdxlWorker } from "../support/sdxlWorker";

const SHA = "a".repeat(40);
const { repository: repo, file } = SDXL;
let root: string;
let folder: string;
let hub: FakeHub;
let worker: ReturnType<typeof sdxlWorker>;
let open: LocalAi[];

beforeEach(async () => {
  root = mkdtempSync(path.join(tmpdir(), "azulejo sdxl "));
  folder = path.join(root, "Drive/Models");
  hub = await new FakeHub().start();
  hub.repos = [{ id: repo, sha: SHA, files: { [file]: publishedSdxl(TENSORS.sdxl), "sd_xl_base_1.0_0.9vae.safetensors": readFileSync(fakeCheckpoint(path.join(root, "vae.safetensors"), TENSORS.sdxl)) } }];
  worker = sdxlWorker(path.join(root, "worker"), readFileSync(fakeCheckpoint(path.join(root, "real.safetensors"), { ...TENSORS.sdxl, extra: [5000] })));
  open = [];
});
afterEach(async () => {
  await Promise.all(open.map((local) => local.close()));
  hub.stop();
  rmSync(root, { recursive: true, force: true });
});
const start = (resources: string | null = worker.resources) => {
  const local = new LocalAi(path.join(root, "data"), path.join(root, "engine"), { hub: hub.url, home: path.join(root, "home"), modelFolder: folder, worker: new SdxlWorker(resources), free: () => 100e9, retryMs: [20, 20] });
  open.push(local);
  return local;
};
const row = (local: LocalAi) => local.downloads.view()[0];
const settled = (local: LocalAi, status: string) => vi.waitFor(() => expect(row(local).status).toBe(status), { timeout: 8000 });
const install = async (local: LocalAi) => local.download(repo, file, SHA, (await local.plan(repo, file)).folder);

it("installs the exact file through the worker, right in the folder, and lists it once", async () => {
  const local = start();
  const plan = await local.plan(repo, file);
  expect(plan).toMatchObject({ target: path.join(folder, file), problem: null, saved: 0, file: { size: 6_938_078_334, sha256: "31e35c80fc4829d14f90153f4c74cd59c90b779f6afe05a74cd6120b893f7e5b", state: "ready" } });
  expect(existsSync(folder)).toBe(false);
  const twice = await Promise.allSettled([install(local), install(local)]);
  expect(twice.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
  await settled(local, "done");
  expect(readdirSync(folder)).toEqual([file]);
  expect(readFileSync(path.join(folder, file)).equals(worker.bytes)).toBe(true);
  expect(worker.requests()).toEqual([0]);
  expect(hub.storage.requests.every(({ range }) => range === "bytes=0-524287")).toBe(true); // Studio itself only read headers
  expect(local.registry.list()).toMatchObject([{ family: "sdxl", source: { repo, revision: SHA, file, sha256: SDXL.sha256 } }]);
  expect(row(local)).toMatchObject({ model: local.registry.list()[0].id, received: SDXL.bytes });
  expect(local.registry.selected).toBeNull();
});

it("leaves every other file to the usual download", async () => {
  const local = start();
  const other = "sd_xl_base_1.0_0.9vae.safetensors";
  await local.download(repo, other, SHA, folder);
  await settled(local, "done");
  expect(row(local).target).toBe(path.join(folder, "stabilityai--stable-diffusion-xl-base-1.0", other));
  expect(worker.requests()).toEqual([]);
});

it("pauses, keeps the partial file over a restart, and resumes only when asked", async () => {
  worker.mode("slow");
  const local = start();
  await install(local);
  await vi.waitFor(() => expect(row(local).received).toBeGreaterThan(SDXL.bytes / 20), { timeout: 5000 });
  expect(row(local).status).toBe("downloading");
  await local.downloads.pause(row(local).id);
  expect(row(local).status).toBe("paused");
  expect(readdirSync(folder)).toEqual([worker.part]);
  await local.close();

  worker.mode("ok");
  const again = start();
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(worker.requests()).toHaveLength(1);
  again.downloads.resume(row(again).id);
  await settled(again, "done");
  expect(worker.requests()[1]).toBeGreaterThan(0);
  expect(readFileSync(path.join(folder, file)).equals(worker.bytes)).toBe(true);
});

it("stops the worker when the app closes, and says so next time", async () => {
  worker.mode("slow");
  const local = start();
  await install(local);
  await vi.waitFor(() => expect(row(local).received).toBeGreaterThan(0), { timeout: 5000 });
  await local.close();
  expect(row(start())).toMatchObject({ status: "paused", message: expect.stringMatching(/closed during/) });
});

it("cancels, and deletes what was saved", async () => {
  worker.mode("slow");
  const local = start();
  await install(local);
  await vi.waitFor(() => expect(existsSync(path.join(folder, worker.part))).toBe(true), { timeout: 5000 });
  await local.downloads.cancel(row(local).id);
  expect(readdirSync(folder)).toEqual([]);
  expect(local.downloads.view()).toEqual([]);
});

it("continues by itself after the connection broke", async () => {
  worker.mode("interrupt");
  const local = start();
  await install(local);
  await settled(local, "done");
  expect(worker.requests().length).toBeGreaterThan(2);
  expect(worker.requests().slice(1).every((offset) => offset > 0)).toBe(true);
});

it.each([
  ["bad", /checksum.*set aside/], ["html", /web page/], ["denied", /doesn't allow access/], ["low", /enough space/], ["offline", /can't be reached/],
] as const)("explains a %s transfer, installs nothing, and can try again", async (mode, reason) => {
  worker.mode(mode);
  const local = start();
  await install(local);
  await settled(local, "failed");
  expect(row(local).message).toMatch(reason);
  expect(existsSync(path.join(folder, file))).toBe(false);
  expect(local.registry.list()).toEqual([]);
  worker.mode("ok");
  local.downloads.resume(row(local).id);
  await settled(local, "done");
  expect(local.registry.list()).toHaveLength(1);
});

it("shows what an earlier download left, also when the list was lost", async () => {
  worker.mode("interrupt");
  const local = start();
  await install(local);
  await vi.waitFor(() => expect(worker.requests().length).toBeGreaterThan(0), { timeout: 5000 });
  await local.close();
  rmSync(path.join(root, "data/models/downloads.json"));
  const { saved, needed } = await start().plan(repo, file);
  expect(saved).toBeGreaterThan(0);
  expect(needed).toBeLessThan(SDXL.bytes + 1e9);
});

it("keeps an unrelated file with the same name", async () => {
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, file), "mine");
  const local = start();
  const target = path.join(folder, "stabilityai--stable-diffusion-xl-base-1.0", file);
  expect(await local.plan(repo, file)).toMatchObject({ conflict: file, target, problem: null });
  await install(local);
  await settled(local, "done");
  expect(readFileSync(path.join(folder, file), "utf8")).toBe("mine");
  expect(local.registry.list()).toMatchObject([{ path: target }]);
});

it("uses a verified file that is already in the folder under another name", async () => {
  mkdirSync(folder, { recursive: true });
  const mine = path.join(folder, "favourite.safetensors");
  writeFileSync(mine, worker.bytes);
  const local = start();
  await install(local);
  await settled(local, "done");
  expect(worker.requests()).toEqual([]);
  expect(local.registry.list()).toMatchObject([{ path: mine }]);
  expect(row(local).target).toBe(mine);
});

it("doesn't install a file that Studio's own check refuses, even with the right checksum", async () => {
  worker = sdxlWorker(path.join(root, "worker"), readFileSync(fakeCheckpoint(path.join(root, "part.safetensors"), { "decoder.x": [9000] })));
  const local = start();
  await install(local);
  await settled(local, "failed");
  expect(row(local).message).toMatch(/isn't a complete model/);
  expect(existsSync(path.join(folder, file))).toBe(false);
});

it("stops when Hugging Face publishes something else, or the worker is missing", async () => {
  expect((await start(null).plan(repo, file)).problem).toBeNull();
  mkdirSync(folder, { recursive: true });
  expect((await start(null).plan(repo, file)).problem).toMatch(/Reinstall/);
  hub.repos[0].files[file] = { ...publishedSdxl(TENSORS.sdxl), sha256: "b".repeat(64) };
  const local = start();
  expect((await local.plan(repo, file)).problem).toMatch(/different file under this name/);
  await expect(install(local)).rejects.toThrow(/different file/);
  expect(worker.requests()).toEqual([]);
});
