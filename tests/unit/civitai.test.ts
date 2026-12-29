import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseModelUrl } from "../../src/lib/server/civitai/civitai";
import { LocalAi } from "../../src/lib/server/local/localAi";
import { fakeCheckpoint, TENSORS } from "../support/fakeCheckpoint";
import { fakeLora, LORA } from "../support/fakeLora";
import { FakeCivitai, sha256 } from "../support/fakeRemote";

const KEY = "civitai-test-key";
const HF = "hf-token-for-another-service";
let root: string;
let civitai: FakeCivitai;
let open: LocalAi[];
let free: number;
let models: string;

beforeEach(async () => {
  root = mkdtempSync(path.join(tmpdir(), "azulejo civitai "));
  models = path.join(root, "home/Fooocus/models");
  civitai = await new FakeCivitai().start();
  open = [];
  free = 100e9;
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const file = (seed: string, tensors = LORA.sdxl) => readFileSync(fakeLora(path.join(root, "source", `${seed}.safetensors`), seed, tensors));
  civitai.models = [
    { id: 11, name: "emma", versions: [{ id: 111, name: "V1", files: [{ id: 1111, bytes: file("emma one") }] }] },
    { id: 12, name: "emma", versions: [{ id: 121, name: "V1", files: [{ id: 1211, bytes: file("emma two") }] }] },
    { id: 13, name: "hana", versions: [{ id: 131, name: "V1", words: ["hana style"], files: [{ id: 1311, bytes: file("hana one") }, { id: 1312, name: "photos.zip", type: "Training Data", bytes: Buffer.from("zip") }] }] },
    {
      id: 14, name: "juana", versions: [
        { id: 142, name: "V2", files: [] },
        { id: 141, name: "V1", files: [{ id: 1411, bytes: file("juana") }] },
      ],
    },
    { id: 15, name: "old", versions: [{ id: 151, name: "V1", baseModel: "SD 1.5", files: [{ id: 1511, bytes: file("old", LORA.sd1) }] }] },
  ];
});
afterEach(async () => {
  await Promise.all(open.map((local) => local.close()));
  civitai.stop();
  rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const start = (options: { key?: string | null } = {}) => {
  const local = new LocalAi(path.join(root, "data"), path.join(root, "engine"), {
    civitai: civitai.url, civitaiKey: options.key === undefined ? KEY : options.key, token: HF, home: path.join(root, "home"), free: () => free, retryMs: [20, 20, 20],
  });
  open.push(local);
  return local;
};
const catalog = (ids = [11, 12, 13, 14, 15]) => JSON.stringify({ creator: "maker", models: ids.map((modelId) => ({ modelId, name: `m${modelId}`, url: `https://civitai.red/models/${modelId}/x` })) });
const synced = async (options: { key?: string | null } = {}) => {
  const local = start(options);
  if (local.catalog.models.length === 0) local.catalog.import(catalog());
  local.sync();
  await local.synced();
  return local;
};
const approve = (local: LocalAi, only?: number[]) => {
  const plan = local.installPlan();
  local.install(undefined, plan.items.filter(({ fileId }) => !only || only.includes(fileId)), plan.folder);
};
const status = (local: LocalAi) => Object.fromEntries(local.downloads.view().map(({ title, status }) => [title, status]));
const finished = (local: LocalAi) => vi.waitFor(() => expect(local.downloads.view().every((each) => each.status === "done" || each.status === "failed")).toBe(true), 5000);
const data = () => path.join(root, "data/models");
const partials = () => readdirSync(data(), { recursive: true }).filter((name) => String(name).endsWith(".part"));

describe("the catalog", () => {
  it("lists the LoRAs of whoever's pictures were imported, without a catalog file", async () => {
    let creator: string | null = null;
    const local = new LocalAi(path.join(root, "data"), path.join(root, "engine"), { civitai: civitai.url, civitaiKey: null, home: path.join(root, "home"), creator: () => creator });
    open.push(local);
    local.sync();
    await local.synced();
    expect(local.catalog.models).toHaveLength(0);
    creator = "maker";
    local.sync();
    await local.synced();
    expect(local.catalog.view().creator).toBe("maker");
    expect(local.catalog.models.length).toBeGreaterThan(2);
  });

  it("imports every ID once, also from the file it finds or remembers", async () => {
    mkdirSync(path.join(root, "home/Downloads"), { recursive: true });
    const file = path.join(root, "home/Downloads/maker-civitai-loras.json");
    writeFileSync(file, catalog([11, 12, 13]));
    const local = start();
    local.sync();
    await local.synced();
    expect(local.catalog.view()).toMatchObject({ creator: "maker", source: file, complete: true });
    expect(local.catalog.models.map(({ id }) => id)).toEqual([11, 12, 13, 14, 15]); // the last two are new publications
    local.catalog.pin(14, 141);
    writeFileSync(file, catalog([11, 99]));
    const again = start();
    again.sync();
    await again.synced();
    expect(again.catalog.models.map(({ id }) => id)).toEqual([11, 12, 13, 14, 15, 99]);
    expect(again.catalog.models.find(({ id }) => id === 14)).toMatchObject({ pinned: 141 });
    expect(again.catalog.models.at(-1)!.problem).toMatch(/no such page/);
  });

  it.each([["text", "nope"], ["no models", "{}"], ["a bad ID", '{"models":[{"modelId":"1","name":"x"}]}'], ["another site", '{"models":[{"modelId":1,"name":"x","url":"https://evil.example/models/1"}]}'], ["another ID", '{"models":[{"modelId":1,"name":"x","url":"https://civitai.com/models/2"}]}'], ["a bad creator", '{"creator":"a&b=c","models":[{"modelId":1,"name":"x"}]}']])("rejects %s", (_name, text) => {
    const local = start();
    expect(() => local.catalog.import(text)).toThrow();
    expect(local.catalog.models).toEqual([]);
  });

  it("follows every page, keeps equal names apart, and leaves out other creators and types", async () => {
    civitai.models.push({ id: 16, name: "theirs", author: "someone-else", versions: [] }, { id: 17, name: "a checkpoint", type: "Checkpoint", versions: [] });
    const local = await synced();
    const { models } = local.catalog.view();
    expect(models.map(({ id }) => id)).toEqual([11, 12, 13, 14, 15]);
    expect(models.filter(({ name }) => name === "emma").map(({ versions }) => versions[0].id)).toEqual([111, 121]);
    expect(models[2].versions[0]).toMatchObject({ words: ["hana style"], files: [{ id: 1311 }] }); // no training data
    expect(models.flatMap(({ versions }) => versions)).toHaveLength(6);
    expect(models[3].versions[0].problem).toMatch(/no adapter file/);
    expect(civitai.calls.filter(({ path }) => path.includes("cursor="))).toHaveLength(3);
    expect(civitai.calls.filter(({ path }) => path !== "/api/v1/me").every(({ authorization }) => authorization === undefined)).toBe(true);
    expect(civitai.downloads).toBe(0);
  });

  it("keeps everything it knew when an answer is partial or missing, and says so", async () => {
    const local = await synced();
    civitai.models[0].name = "emma renamed";
    civitai.models.splice(1, 1);
    civitai.broken = { page: 1, status: 429 };
    local.sync();
    await local.synced();
    expect(local.catalog.view()).toMatchObject({ complete: false, message: expect.stringMatching(/limiting requests.*out of date/) });
    expect(local.catalog.models.map(({ id }) => id).sort()).toEqual([11, 12, 13, 14, 15]);
    expect(local.catalog.models.find(({ id }) => id === 11)!.name).toBe("emma renamed");
    civitai.stop();
    const offline = await synced();
    expect(offline.catalog.models).toHaveLength(5);
    expect(offline.catalog.view().complete).toBe(false);
    expect(offline.installPlan().items).toHaveLength(4);
  });

  it("notices new versions, and keeps ones that disappeared", async () => {
    const local = await synced();
    const [emma] = civitai.models;
    emma.versions = [{ id: 112, name: "V2", files: [{ id: 1121, bytes: Buffer.from("x") }] }];
    local.sync();
    await local.synced();
    expect(local.catalog.models[0].versions).toMatchObject([{ id: 112 }, { id: 111, gone: true }]);
  });

  it("adds a model by its address, at one version", async () => {
    civitai.models.push({ id: 20, name: "extra", author: "friend", versions: [{ id: 201, name: "V1", files: [] }] });
    const local = await synced();
    expect(await local.catalog.addUrl("https://civitai.red/models/20/extra?modelVersionId=201")).toEqual({ modelId: 20, versionId: 201 });
    await expect(local.catalog.addUrl("https://civitai.com/models/20?modelVersionId=9")).rejects.toThrow(/no such version/);
    await expect(local.catalog.addUrl("https://civitai.com.evil.example/models/20")).rejects.toThrow(/Paste/);
    expect(local.catalog.models.find(({ id }) => id === 20)).toMatchObject({ author: "friend", listed: false });
  });

  it.each(["https://civitai.com/user/x", "javascript:alert(1)", "https://user@evil.example/models/1", "-5", "", "https://civitai.com/models/1x"])("doesn't take %j for a model", (text) => expect(parseModelUrl(text)).toBeNull());
});

describe("matching and planning", () => {
  it("finds local copies by their whole content, not their name", async () => {
    writeFileSync(path.join(mkdirs("loras"), "another name.safetensors"), civitai.models[0].versions[0].files[0].bytes);
    fakeLora(path.join(models, "loras/emma_lora.safetensors"), "something else");
    fakeCheckpoint(path.join(models, "base.safetensors"), TENSORS.sdxl);
    const before = statSync(path.join(models, "loras/another name.safetensors"));
    const local = await synced();
    const plan = local.installPlan();
    expect(plan).toMatchObject({ installed: 1, pending: 0, upgrades: [] });
    expect(plan.items.map(({ modelId, versionId, fileId }) => [modelId, versionId, fileId])).toEqual([[12, 121, 1211], [13, 131, 1311], [14, 141, 1411]]);
    expect(plan.items[0].note).toMatch(/emma_lora.* similar name but different content/);
    expect(plan.items[2].note).toMatch(/V2 can't be installed/);
    expect(plan.excluded).toMatchObject([
      { modelId: 14, version: "V2", reason: expect.stringMatching(/no adapter file/) },
      { modelId: 15, reason: expect.stringMatching(/SD 1.5, not Stable Diffusion XL/) },
    ]);
    const after = statSync(path.join(models, "loras/another name.safetensors"));
    expect([after.ino, after.mtimeMs]).toEqual([before.ino, before.mtimeMs]);
    expect(readdirSync(data()).filter((name) => name.endsWith(".safetensors"))).toEqual([]);
    expect(local.scan.view()).toHaveLength(1); // LoRAs aren't offered as checkpoints
  });

  it("suggests folders that look right, and scans them only when asked", async () => {
    const folder = path.join(root, "home/Projects/a video/LoRAs");
    mkdirSync(folder, { recursive: true });
    mkdirSync(path.join(root, "home/empty/loras"), { recursive: true });
    writeFileSync(path.join(folder, "e.safetensors"), civitai.models[0].versions[0].files[0].bytes);
    mkdirs("loras");
    const local = await synced();
    expect(local.catalogView().suggested).toEqual([{ path: folder, files: 1 }]);
    expect(local.installPlan().installed).toBe(0);
    local.addFolder(folder);
    await local.loras.settled();
    expect(local.catalogView().suggested).toEqual([]);
    expect(local.installPlan().installed).toBe(1);
  });

  it("offers a newer version only as an option, and respects a pin", async () => {
    const [emma] = civitai.models;
    writeFileSync(path.join(mkdirs("loras"), "e.safetensors"), emma.versions[0].files[0].bytes);
    emma.versions.unshift({ id: 112, name: "V2", files: [{ id: 1121, bytes: readFileSync(fakeLora(path.join(root, "v2.safetensors"), "v2")) }] });
    const local = await synced();
    expect(local.installPlan()).toMatchObject({ installed: 1, upgrades: [{ modelId: 11, versionId: 112 }] });
    local.catalog.pin(11, 111);
    expect(local.installPlan().upgrades).toEqual([]);
    local.catalog.pin(11, 112);
    expect(local.installPlan().items[0]).toMatchObject({ modelId: 11, versionId: 112 });
    local.catalog.pin(14, 142); // unavailable: nothing else is taken instead
    expect(local.installPlan().items.some(({ modelId }) => modelId === 14)).toBe(false);
  });

  it("leaves out ambiguous, unsafe, unverifiable, paid and generation-only files, and downloads twins once", async () => {
    const bytes = civitai.models[0].versions[0].files[0].bytes;
    const version = (id: number, files: object[], extra = {}) => ({ id: id * 10, name: "V1", files: files as never, extra });
    civitai.models = [
      { id: 1, name: "one", versions: [version(1, [{ id: 1, bytes }])] },
      { id: 2, name: "twin", versions: [version(2, [{ id: 2, bytes }])] },
      { id: 3, name: "two files", versions: [version(3, [{ id: 3, bytes }, { id: 33, bytes: Buffer.from("other") }])] },
      { id: 4, name: "pickle", versions: [version(4, [{ id: 4, bytes, name: "x.ckpt", format: "PickleTensor" }])] },
      { id: 5, name: "no hash", versions: [version(5, [{ id: 5, bytes, hash: "zz" }])] },
      { id: 6, name: "early", versions: [version(6, [{ id: 6, bytes }], { availability: "EarlyAccess" })] },
      { id: 7, name: "online only", versions: [version(7, [{ id: 7, bytes }], { usageControl: "Generation" })] },
    ];
    const local = start();
    local.catalog.import(catalog([1]));
    local.sync();
    await local.synced();
    const plan = local.installPlan();
    expect(plan.items.map(({ modelId }) => modelId)).toEqual([1]);
    expect(plan.excluded.map(({ reason }) => reason)).toEqual([/same file as one/, /2 adapter files/, /Only .safetensors/, /can't be verified/, /early access/, /only allows using/].map((pattern) => expect.stringMatching(pattern)));
  });
});

const mkdirs = (name: string) => {
  mkdirSync(path.join(models, name), { recursive: true });
  return path.join(models, name);
};

describe("one approval for a batch", () => {
  it("transfers nothing before it, then installs, verifies and registers everything", async () => {
    const local = await synced();
    const plan = local.installPlan();
    expect(plan.items).toHaveLength(4);
    expect(civitai.downloads).toBe(0);
    expect(local.downloads.view()).toEqual([]);
    local.install(undefined, plan.items, plan.folder);
    local.install(undefined, plan.items, plan.folder); // a second click
    expect(local.downloads.view()).toHaveLength(4);
    await finished(local);
    expect(new Set(Object.values(status(local)))).toEqual(new Set(["done"]));
    expect(civitai.downloads).toBe(4);
    expect(local.loras.list().map(({ sha256 }) => sha256).sort()).toEqual(plan.items.map((item) => item.sha256).sort());
    // Two files called emma.safetensors, side by side.
    expect(existsSync(path.join(data(), "civitai--11-111/emma.safetensors"))).toBe(true);
    expect(existsSync(path.join(data(), "civitai--12-121/emma.safetensors"))).toBe(true);
    expect(partials()).toEqual([]);

    // A second sync, and a restart, find nothing to do.
    const sent = civitai.storage.sent;
    local.sync();
    await local.synced();
    expect(local.installPlan()).toMatchObject({ items: [], installed: 4 });
    const again = await synced();
    expect(again.installPlan()).toMatchObject({ items: [], installed: 4 });
    expect(civitai.downloads).toBe(4);
    expect(civitai.storage.sent).toBe(sent);
  });

  it("sends the key only to Civitai, and writes it nowhere", async () => {
    const local = await synced();
    approve(local, [1111]);
    await finished(local);
    expect(civitai.calls.at(-1)!.authorization).toBe(`Bearer ${KEY}`);
    expect(civitai.storage.requests).toMatchObject([{ authorization: undefined }]);
    for (const name of readdirSync(data()).filter((each) => each.endsWith(".json"))) {
      const text = readFileSync(path.join(data(), name), "utf8");
      for (const secret of [KEY, HF, "signature"]) expect(text).not.toContain(secret);
    }
    expect(JSON.stringify([await local.view(), local.catalogView(), local.installPlan()])).not.toContain(KEY);
  });

  it("only starts what was reviewed", async () => {
    const local = await synced();
    const { items, folder } = local.installPlan();
    for (const change of [{ sha256: "0".repeat(64) }, { size: 1 }, { versionId: 142 }, { fileId: 1312 }]) expect(() => local.install(undefined, [items[0], { ...items[1], ...change }], folder)).toThrow(/list changed/);
    expect(() => local.install(undefined, items, "/elsewhere")).toThrow(/destination changed/);
    expect(() => local.install(undefined, [], folder)).toThrow(/at least one/);
    expect(local.downloads.view()).toEqual([]);

    // The creator replaces a version between the review and the approval.
    civitai.models[0].versions = [{ id: 112, name: "V2", files: [{ id: 1121, bytes: Buffer.from("new") }] }];
    local.sync();
    await local.synced();
    expect(() => local.install(undefined, items, folder)).toThrow(/list changed/);
    expect(civitai.downloads).toBe(0);
  });

  it("needs a key, but matches and plans without one", async () => {
    const local = await synced({ key: null });
    const plan = local.installPlan();
    expect(plan).toMatchObject({ key: "missing" });
    expect(plan.items).toHaveLength(4);
    expect(() => local.install(undefined, plan.items, plan.folder)).toThrow(/API key/);
    expect(civitai.downloads).toBe(0);
  });

  it("accepts a key that is added while the app is open", async () => {
    const local = await synced({ key: null });
    const { items, folder } = local.installPlan();
    await expect(local.checkCivitaiKey("wrong")).rejects.toThrow(/didn't accept this key/);
    await local.checkCivitaiKey(KEY);
    expect(local.installPlan().key).toBe("missing"); // checking doesn't keep it
    await local.useCivitaiKey(` ${KEY}\n`);
    expect(local.installPlan().key).toBe("ready");
    expect(civitai.downloads).toBe(0); // a key alone starts nothing
    local.install(undefined, items, folder);
    await finished(local);
    expect(local.loras.list()).toHaveLength(4);
    expect(civitai.storage.requests.every(({ authorization }) => authorization === undefined)).toBe(true);
    await local.useCivitaiKey("");
    expect(local.installPlan().key).toBe("missing");
  });

  it("notices a key that Civitai stopped accepting, but not because it's offline", async () => {
    const local = await synced();
    expect(local.installPlan().key).toBe("ready");
    civitai.key = "a-new-one";
    local.sync();
    await local.synced();
    expect(local.installPlan().key).toBe("refused");
    expect(() => approve(local)).toThrow(/no longer accepts/);
    expect(civitai.downloads).toBe(0);
    await local.useCivitaiKey("a-new-one");
    expect(local.installPlan().key).toBe("ready");
    civitai.stop();
    await expect(local.checkCivitaiKey("a-new-one")).rejects.toThrow(/can't be reached/);
    local.sync();
    await local.synced();
    expect(local.installPlan().key).toBe("ready");
  });

  it("never replaces a file that is in the way, and starts none of the batch", async () => {
    const local = await synced();
    const target = path.join(data(), "civitai--11-111/emma.safetensors");
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, "mine");
    expect(local.installPlan().items.map(({ conflict }) => conflict)).toEqual([target, null, null, null]);
    expect(() => approve(local)).toThrow(/different file where emma V1/);
    expect(local.downloads.view()).toEqual([]);
    expect(readFileSync(target, "utf8")).toBe("mine");
  });

  it("starts nothing without enough space for the whole batch", async () => {
    const local = await synced();
    free = 1e9 + local.installPlan().items[0].size;
    expect(local.installPlan().free).toBe(local.installPlan().items[0].size);
    expect(() => approve(local)).toThrow(/enough space .*too little/);
    expect(local.downloads.view()).toEqual([]);
    approve(local, [1111]);
    await finished(local);
    expect(status(local)).toEqual({ "emma V1": "done" });
  });

  it("continues with the rest when one file is corrupt, refused, or not what it claims", async () => {
    civitai.models.push({ id: 18, name: "fake", versions: [{ id: 181, name: "V1", files: [{ id: 1811, bytes: readFileSync(fakeCheckpoint(path.join(root, "c.safetensors"), TENSORS.sdxl)) }] }] });
    const local = await synced();
    civitai.behave(1111, { corrupt: true });
    civitai.storage.files.delete("/files/121/1211");
    approve(local);
    await finished(local);
    const view = Object.fromEntries(local.downloads.view().map(({ repo, status, message }) => [repo, [status, message]]));
    expect(view["civitai/11-111"]).toEqual(["failed", expect.stringMatching(/checksum/)]);
    expect(view["civitai/12-121"]).toEqual(["failed", expect.stringMatching(/no such/)]);
    expect(view["civitai/18-181"]).toEqual(["failed", expect.stringMatching(/isn't a LoRA/)]);
    expect(view["civitai/13-131"][0]).toBe("done");
    expect(view["civitai/14-141"][0]).toBe("done");
    expect(local.loras.list()).toHaveLength(2);
    expect(partials()).toEqual([]);

    // A retry needs no second approval.
    civitai.behave(1111, {});
    local.downloads.resume(local.downloads.view().find(({ repo }) => repo === "civitai/11-111")!.id);
    await vi.waitFor(() => expect(local.loras.list()).toHaveLength(3));
  });

  it("resumes broken transfers by itself, and waits when it is told to", async () => {
    const local = await synced();
    civitai.behave(1111, { cut: { after: 500, times: 2 } });
    civitai.behave(1211, { error: { status: 503, times: 2 } });
    approve(local, [1111, 1211]);
    await finished(local);
    expect(status(local)).toEqual({ "emma V1": "done" });
    expect(local.downloads.view().map((each) => each.status)).toEqual(["done", "done"]);
    const ranges = civitai.storage.requests.filter(({ path }) => path === "/files/111/1111").map(({ range }) => range);
    expect(ranges).toEqual([undefined, "bytes=500-", "bytes=1000-"]);
  });

  it("gives up on a problem that stays, with a reason", async () => {
    const local = await synced();
    civitai.behave(1111, { error: { status: 500, times: 99 } });
    approve(local, [1111]);
    await finished(local);
    expect(local.downloads.view()[0]).toMatchObject({ status: "failed", message: expect.stringMatching(/error 500/) });
    expect(civitai.downloads).toBe(4);
  });

  it("continues an approved batch after a restart, but never a paused or canceled one", async () => {
    const local = await synced();
    for (const id of [1111, 1211, 1311]) civitai.behave(id, { hold: 300 });
    approve(local, [1111, 1211, 1311, 1411]);
    // Let the last one prove that the service works, which starts the others two at a time.
    await local.downloads.all("pause");
    local.downloads.resume(local.downloads.view()[3].id);
    await vi.waitFor(() => expect(local.downloads.view()[3].status).toBe("done"));
    await local.downloads.all("resume");
    await vi.waitFor(() => expect(local.downloads.view().map(({ received }) => received).slice(0, 3)).toEqual([300, 300, 0]));
    const [first, second] = local.downloads.view();
    await local.downloads.pause(first.id);
    await vi.waitFor(() => expect(local.downloads.view()[2].received).toBe(300));
    await local.downloads.cancel(second.id);
    expect(partials()).toHaveLength(2);
    await local.downloads.cancel(local.downloads.view()[2].id); // the finished one only leaves the list
    await local.close();
    for (const id of [1111, 1211, 1311]) civitai.behave(id, {});
    const requests = civitai.downloads;

    const again = start();
    await vi.waitFor(() => expect(again.downloads.view().map(({ title, status }) => [title, status])).toEqual([["emma V1", "paused"], ["hana V1", "done"]]));
    expect(civitai.downloads).toBe(requests + 1);
    expect(civitai.storage.requests.at(-1)).toMatchObject({ path: "/files/131/1311", range: "bytes=300-" });
    await again.downloads.all("resume");
    await finished(again);
    expect(again.loras.list()).toHaveLength(3);
    again.sync();
    await again.synced();
    expect(again.installPlan().items.map(({ modelId }) => modelId)).toEqual([12]); // a refresh starts nothing
    expect(civitai.downloads).toBe(requests + 2);
  });

  it("tries one file of a batch before starting the others", async () => {
    const local = await synced();
    civitai.behave(1111, { hold: 300 });
    approve(local);
    await vi.waitFor(() => expect(local.downloads.view()[0].received).toBe(300));
    expect(local.downloads.view().slice(1)).toMatchObject(Array(3).fill({ status: "queued", message: expect.stringMatching(/first file/) }));
    expect(civitai.downloads).toBe(1);
    civitai.behave(1111, {});
    await local.downloads.pause(local.downloads.view()[0].id);
    local.downloads.resume(local.downloads.view()[0].id);
    await finished(local);
    expect(new Set(Object.values(status(local)))).toEqual(new Set(["done"]));
  });

  it("stops the batch when the first file shows that the service or key doesn't work", async () => {
    const local = await synced();
    civitai.key = "wrong"; // the key was revoked after it was checked
    approve(local);
    const settled = () => vi.waitFor(() => expect(local.downloads.view().map(({ status }) => status)).toEqual(["paused", "paused", "paused", "failed"]));
    await settled();
    expect(civitai.downloads).toBe(1);
    expect(local.downloads.view()[0].message).toMatch(/because emma V1 couldn't/);
    expect(local.downloads.view()[3]).toMatchObject({ title: "emma V1", message: expect.stringMatching(/API key/) });
    // Resuming tries another file, so one refused model can't block the rest.
    civitai.key = KEY;
    await local.downloads.all("resume");
    await finished(local);
    expect(local.loras.list()).toHaveLength(4);
  });

  it("creates the chosen folder, but never in place of a missing drive", async () => {
    const local = await synced();
    const drive = path.join(root, "drive");
    expect(() => local.chooseDownloadFolder("/media/azulejo-no-such-drive/LoRAs")).toThrow(/isn't connected/);
    mkdirSync(drive);
    local.chooseDownloadFolder(path.join(drive, "Azulejo/LoRAs"));
    expect(local.installPlan().folder).toBe(path.join(drive, "Azulejo/LoRAs"));
    civitai.behave(1111, { hold: 300 });
    approve(local, [1111, 1211]);
    await vi.waitFor(() => expect(local.downloads.view()[0].received).toBe(300));
    await local.close();
    rmSync(path.join(drive, "Azulejo"), { recursive: true }); // unplugged

    const again = start(); // remembers the folder, and would continue the batch
    await finished(again);
    expect(again.downloads.view()).toMatchObject(Array(2).fill({ status: "failed", message: expect.stringMatching(/Connect its drive/) }));
    expect(readdirSync(drive)).toEqual([]);
    expect(again.installPlan()).toMatchObject({ folder: path.join(drive, "Azulejo/LoRAs"), writable: false });
  });

  it("follows redirects only to trusted hosts", async () => {
    const local = await synced();
    civitai.redirect = "http://evil.example";
    approve(local, [1111]);
    await finished(local);
    expect(local.downloads.view()[0]).toMatchObject({ status: "failed", message: expect.stringMatching(/redirected to evil\.example, which isn't a trusted/) });
    expect(local.loras.list()).toEqual([]);
  });
});

it("uses a known file's published identity in requests, and explains what is wrong with others", async () => {
  const local = await synced();
  approve(local, [1111, 1311]);
  await finished(local);
  const base = local.registry.add(fakeCheckpoint(path.join(root, "xl.safetensors"), TENSORS.sdxl)).id;
  const old = local.registry.add(fakeCheckpoint(path.join(root, "sd1.safetensors"))).id;
  const [emma] = civitai.models;
  const lora = { sha256: sha256(emma.versions[0].files[0].bytes), name: "whatever", strength: 0.7, modelId: 999, versionId: 5, versionName: "V9" };
  const input = { mode: "local" as const, model: base, prompt: "x", aspectRatio: "1:1", settings: { negativePrompt: "", steps: 1, guidance: 1, seed: 1, loras: [lora] } };
  expect(local.prepare(input).settings!.loras).toEqual([{ sha256: lora.sha256, name: "emma", strength: 0.7, modelId: 11, versionId: 111, versionName: "V1" }]);
  expect(() => local.prepare({ ...input, model: old })).toThrow(/LoRA for Stable Diffusion XL/);
  expect(() => local.prepare({ ...input, prompt: "a <LORA:/etc/passwd:1>" })).toThrow(/<lora:…> tag/);
  expect(() => local.prepare({ ...input, settings: { ...input.settings, loras: [lora, lora] } })).toThrow(/twice/);
  rmSync(path.join(data(), "civitai--11-111/emma.safetensors"));
  expect(() => local.prepare(input)).toThrow(/Missing on this computer: whatever V9 \(SHA-256/);
});
