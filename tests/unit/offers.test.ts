import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type OffersView } from "../../src/lib/offers";
import { LocalAi } from "../../src/lib/server/local/localAi";
import { Offers, type Listed } from "../../src/lib/server/mixer/offers";
import known from "../../src/lib/server/mixer/offers.json";
import { fakeLora } from "../support/fakeLora";
import { FakeCivitai, FakeHub, sha256 } from "../support/fakeRemote";

const SHA = "a".repeat(40);
let root: string, hub: FakeHub, civitai: FakeCivitai, list: Listed[];
let open: LocalAi[];
const loras = () => path.join(root, "LoRAs");
const picture = vi.fn<typeof fetch>();

beforeEach(async () => {
  root = mkdtempSync(path.join(tmpdir(), "azulejo offers "));
  hub = await new FakeHub().start();
  civitai = await new FakeCivitai().start();
  open = [];
  const [free, keyed] = ["free", "keyed"].map((name) => readFileSync(fakeLora(path.join(root, "source", `${name}.safetensors`), name)));
  hub.repos = [{ id: "maker/light", sha: SHA, files: { "light.safetensors": free } }];
  await fetch(`${hub.url}/api/models/maker/light?blobs=true`); // the stand-in only has files that were listed
  civitai.models = [{ id: 7, name: "Dress", versions: [{ id: 70, name: "V1", files: [{ id: 700, bytes: keyed }] }] }];
  await fetch(`${civitai.url}/api/v1/models/7`);
  const base = { name: "Published name", author: "maker", use: "Tests", url: "https://civitai.com/models/7", base: "SDXL 1.0", license: "MIT", strength: 0.6, note: null };
  list = [
    { ...base, id: "hf-light", slot: "lighting", title: "Studio light", words: ["studio lighting"], size: free.length, sha256: sha256(free), file: "light.safetensors", pictures: ["https://pictures.example/original=true/1"], hub: { repo: "maker/light", revision: SHA } },
    { ...base, id: "civitai-7", slot: "clothing", title: "Red dress", words: [], size: keyed.length, sha256: sha256(keyed), file: "dress_v1.safetensors", pictures: [], civitai: { modelId: 7, versionId: 70, fileId: 700 } },
  ];
  const bytes = await sharp({ create: { width: 40, height: 60, channels: 3, background: "red" } }).png().toBuffer();
  picture.mockReset().mockImplementation(async () => new Response(new Uint8Array(bytes), { headers: { "Content-Type": "image/png" } }));
});
afterEach(async () => {
  await Promise.all(open.map((local) => local.close()));
  hub.stop();
  civitai.stop();
  rmSync(root, { recursive: true, force: true });
});
const start = (civitaiKey: string | null = null) => {
  const local = new LocalAi(path.join(root, "data"), path.join(root, "engine"), { hub: hub.url, civitai: civitai.url, civitaiKey, home: path.join(root, "home"), loraFolder: loras(), retryMs: [] });
  open.push(local);
  local.chooseDownloadFolder(loras());
  const offers = new Offers(path.join(root, "data"), { downloads: local.downloads, loras: local.loras, loraFolder: () => local.newLoras(), civitaiState: () => local.civitaiState() }, list, picture);
  local.accompany = (hash, target) => offers.accompany(hash, target);
  return { local, offers };
};
const states = ({ items }: OffersView) => items.map(({ state }) => state);
const total = () => list.reduce((sum, { size }) => sum + size, 0);

it("lists only complete, compatible files from the two services, each once", () => {
  const all = known as Listed[];
  expect(new Set(all.map(({ sha256 }) => sha256)).size).toBe(all.length);
  expect(new Set(all.map(({ title }) => title.toLowerCase())).size).toBe(all.length);
  for (const slot of ["clothing", "photography", "background", "lighting", "other"]) expect(all.filter((each) => each.slot === slot).length).toBeGreaterThanOrEqual(5);
  for (const each of all) {
    expect(each.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(each.file).toMatch(/\.safetensors$/);
    expect(each.base).toMatch(/^SDXL/);
    expect(each.title).toMatch(/^[\w .,-]+$/);
    expect(each.strength).toBeGreaterThan(0);
    expect(each.strength).toBeLessThanOrEqual(2);
    expect(Boolean(each.civitai) !== Boolean(each.hub)).toBe(true);
    expect(new URL(each.url).hostname).toMatch(/^(civitai\.com|huggingface\.co)$/);
    expect(each.pictures.length).toBeGreaterThan(0);
    for (const url of each.pictures) expect(new URL(url).hostname).toMatch(/^(image\.civitai\.com|huggingface\.co)$/);
  }
});

it("installs what needs no key at once, and the rest by itself when the key is there", async () => {
  const { local, offers } = start();
  expect(states(offers.view())).toEqual(["open", "open"]);
  expect(offers.view().key).toBe("missing");
  offers.approve(["hf-light", "civitai-7"], total());
  await vi.waitFor(() => expect(states(offers.view())).toEqual(["installed", "approved"]), 3000);
  expect(readdirSync(path.join(loras(), "Lighting")).sort()).toEqual(["Studio light.metadata.json", "Studio light.preview.webp", "Studio light.safetensors"]);
  expect(local.loras.list().find(({ sha256 }) => sha256 === list[0].sha256)).toMatchObject({ name: "Studio light", words: ["studio lighting"], preview: true });
  await local.close();

  const again = start("civitai-test-key"); // after a restart, without another approval
  again.offers.begin();
  await vi.waitFor(() => expect(states(again.offers.view())).toEqual(["installed", "installed"]), 3000);
  expect(existsSync(path.join(loras(), "Clothing", "Red dress.safetensors"))).toBe(true);
  again.offers.approve(["hf-light", "civitai-7"], total()); // nothing comes twice
  expect(again.local.downloads.view()).toHaveLength(2);
});

it("starts nothing when the list isn't the one that was seen, and doesn't bring back a canceled file", async () => {
  const { local, offers } = start("civitai-test-key");
  expect(() => offers.approve(["hf-light"], 1)).toThrow("The list changed");
  expect(() => offers.approve(["other"], 0)).toThrow("The list changed");
  expect(() => offers.approve([], 0)).toThrow("Select at least one");
  expect(local.downloads.view()).toEqual([]);
  offers.approve(["hf-light"], list[0].size);
  await local.downloads.cancel(local.downloads.view()[0].id);
  offers.begin();
  expect(local.downloads.view()).toEqual([]);
  expect(states(offers.view())).toEqual(["open", "open"]);
});

it("says so where the folder can only be read", () => {
  const { local } = start();
  const offers = new Offers(path.join(root, "data"), { downloads: local.downloads, loras: local.loras, loraFolder: () => ({ ...local.newLoras(), writable: false }), civitaiState: () => "ready" }, list, picture);
  expect(() => offers.approve(["hf-light"], list[0].size)).toThrow("can only read");
  expect(local.downloads.view()).toEqual([]);
});

it("fetches a picture once, small, and only from the list", async () => {
  const { offers } = start();
  const [one, two] = await Promise.all([offers.picture("hf-light", 0), offers.picture("hf-light", 0)]);
  expect(one).toBe(two);
  expect(await offers.picture("hf-light", 0)).toBe(one);
  expect(picture).toHaveBeenCalledTimes(1);
  expect(picture.mock.calls[0][0]).toBe("https://pictures.example/width=800/1");
  expect(await offers.picture("hf-light", 5)).toBeNull();
  picture.mockResolvedValueOnce(new Response("<html>", { headers: { "Content-Type": "text/html" } }));
  list[0].pictures.push("https://pictures.example/2");
  expect(await offers.picture("hf-light", 1)).toBeNull();
});
