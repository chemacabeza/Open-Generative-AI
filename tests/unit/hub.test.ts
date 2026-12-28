import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isModelPage, mayAskShell, openHubLink } from "../../desktop/links";
import { hubUrl, isHubUrl, isSafePath, parseRepoId, SIGN_IN } from "../../src/lib/hubLinks";
import { RECOMMENDED, type Recommended } from "../../src/lib/recommended";
import { Hub } from "../../src/lib/server/hub/hub";
import { publish } from "../../src/lib/server/hub/downloads";
import { onRoot } from "../../src/lib/server/local/drives";
import { LocalAi } from "../../src/lib/server/local/localAi";
import { fakeCheckpoint, TENSORS } from "../support/fakeCheckpoint";
import { fakeLora } from "../support/fakeLora";
import { FakeHub, sha256 } from "../support/fakeRemote";

const SHA = "a".repeat(40);
let root: string;
let hub: FakeHub;
let open: LocalAi[];
let free: number;
let folder: string;
const checkpoint = (name: string, tensors: Record<string, number[]> = TENSORS.sdxl) => readFileSync(fakeCheckpoint(path.join(root, "source", `${name}.safetensors`), { ...tensors, [`extra.${name}`]: [2000] }));

beforeEach(async () => {
  root = mkdtempSync(path.join(tmpdir(), "azulejo hub "));
  hub = await new FakeHub().start();
  open = [];
  free = 100e9;
  folder = path.join(root, "Drive/Models");
  hub.repos = [
    {
      id: "maker/vases", sha: SHA,
      files: {
        "vase_xl.safetensors": checkpoint("xl"), "vase_LCM.safetensors": checkpoint("lcm", TENSORS.sd1), "style-lora.safetensors": readFileSync(fakeLora(path.join(root, "l.safetensors"))),
        "inpaint.safetensors": checkpoint("in", { ...TENSORS.sd1, "model.diffusion_model.input_blocks.0.0.weight": [320, 9, 3, 3] }), "old.ckpt": 5000, "unet/diffusion_pytorch_model.safetensors": 5000,
        "big-00001-of-00002.safetensors": 5000, "README.md": 10,
      },
    },
    { id: "maker/locked", sha: SHA, gated: "auto", files: { "model.safetensors": checkpoint("locked") } },
    { id: "other/vase-two", sha: SHA, files: { "a.safetensors": checkpoint("a") } },
  ];
});
afterEach(async () => {
  await Promise.all(open.map((local) => local.close()));
  hub.stop();
  rmSync(root, { recursive: true, force: true });
});
const start = (token: string | null = null, modelFolder = folder) => {
  const local = new LocalAi(path.join(root, "data"), path.join(root, "engine"), { hub: hub.url, token, home: path.join(root, "home"), loraFolder: path.join(root, "Drive/Adapters"), modelFolder, free: () => free, retryMs: [20, 20] });
  open.push(local);
  return local;
};
const settled = (local: LocalAi, status: string) => vi.waitFor(() => expect(local.downloads.view()[0].status).toBe(status), 5000);
const parts = () => (existsSync(folder) ? readdirSync(folder, { recursive: true }) : []).map(String).filter((name) => name.endsWith(".part"));

it.each([
  ["author/name", "author/name"], [" https://huggingface.co/a/b/tree/main?x=1 ", "a/b"], ["hf.co/a/b", "a/b"], ["https://evil.example/a/b", null], ["https://huggingface.co/datasets/x", null],
  ["a/../b", null], ["a/..", null], ["../b", null], ["just words", null], ["a/b/c", null], ["a/b?x", null],
])("reads the repository in %j", (text, id) => expect(parseRepoId(text)).toBe(id));

it("accepts only plain file paths and model pages", () => {
  for (const good of ["a.safetensors", "dir/a b.safetensors"]) expect(isSafePath(good)).toBe(true);
  for (const bad of ["../a", "/a", "a//b", "a/./b", "a\\b", "a\0"]) expect(isSafePath(bad)).toBe(false);
  for (const good of ["https://photos.app.goo.gl/AbCdEfGh12345678", "https://huggingface.co/a/b", "https://civitai.com/models/5", "https://civitai.com/models/5?modelVersionId=6", "https://civitai.com/user/account/security", "https://civitai.com/images/7", "https://image.civitai.com/xG1nkqKTMzGDvpLrqFT7WA/0a1b-2c/original=true/0a1b-2c.jpeg"]) expect(isModelPage(good)).toBe(true);
  for (const bad of ["https://photos.app.goo.gl.evil.example/AbCdEfGh12345678", "https://photos.google.com/login", "http://huggingface.co/a/b", "https://civitai.com/user/account/security/../../x", "https://civitai.com/user/account/security?next=https://evil.example", "https://civitai.com.evil.example/user/account/security", "https://huggingface.co.evil.example/a/b", "https://civitai.com/models/5/../../x", "file:///etc/passwd", "azulejo://studio/", "https://civitai.com/api/download/models/5", "https://image.civitai.com/a/b/original=true/../x.jpeg", "https://image.civitai.com.evil.example/a/b/original=true/b.jpeg", "https://image.civitai.com/a/b/original=true/b.html"]) expect(isModelPage(bad)).toBe(false);
  expect(() => new Hub(null, "https://evil.example")).toThrow();
});

describe("links to Hugging Face", () => {
  const revision = "0123456789abcdef0123456789abcdef01234567";
  const repo = "black-forest-labs/FLUX.1-schnell";
  const base = `https://huggingface.co/${repo}`;
  const both = (path: string) => (["page", "download"] as const).map((action) => hubUrl({ action, repo, revision, path }));
  const long = `${"nested folder/".repeat(20)}${"x".repeat(80)}.safetensors`;

  it.each([
    ["ae.safetensors", "ae.safetensors"],
    ["text_encoder_2/model-00001-of-00002.safetensors", "text_encoder_2/model-00001-of-00002.safetensors"],
    ["a b/ñ #1?x=%2e%2e&y.safetensors", "a%20b/%C3%B1%20%231%3Fx%3D%252e%252e%26y.safetensors"],
    [long, long.replaceAll(" ", "%20")],
  ])("keep the revision and the whole path of %j", (path, encoded) => {
    const urls = both(path);
    expect(urls).toEqual([`${base}/blob/${revision}/${encoded}`, `${base}/resolve/${revision}/${encoded}?download=true`]);
    // Nothing changes when a browser reads them, and the shell accepts exactly these.
    for (const url of urls) {
      expect(new URL(url!).href).toBe(url);
      expect(isModelPage(url!)).toBe(true);
    }
  });

  it("also lead to the sign-in and the model's page", () => {
    expect(hubUrl({ action: "sign-in" })).toBe("https://huggingface.co/login");
    expect(hubUrl({ action: "tokens" })).toBe("https://huggingface.co/settings/tokens");
    expect(isModelPage("https://huggingface.co/settings/tokens")).toBe(true);
    expect(hubUrl({ action: "model", repo })).toBe(base);
    expect([SIGN_IN, base].every(isHubUrl)).toBe(true);
  });

  const good = { action: "download", repo, revision, path: "ae.safetensors" };
  it.each([
    null, "x", {}, { ...good, action: "open" }, { ...good, action: undefined }, { ...good, revision: "main" }, { ...good, revision: `${revision}/..` }, { ...good, revision: undefined },
    { ...good, repo: "FLUX" }, { ...good, repo: "../x" }, { ...good, repo: "a/b/c" }, { ...good, repo: "settings/tokens" }, { ...good, repo: "Datasets/x" }, { ...good, repo: "https://evil.example/a" }, { ...good, repo: "user:pass@evil.example/x" }, { ...good, repo: ["a/b"] },
    { ...good, path: "" }, { ...good, path: "../x" }, { ...good, path: "a/../../x" }, { ...good, path: "/x" }, { ...good, path: "a//b" }, { ...good, path: "a\\b" }, { ...good, path: "a\nb" }, { ...good, path: "\ud800" }, { ...good, path: 5 }, { ...good, path: "x".repeat(400) },
  ])("aren't made from %j", (link) => expect(hubUrl(link)).toBeNull());

  it.each([
    `${base}/resolve/main/ae.safetensors?download=true`, `${base}/resolve/${revision}/ae.safetensors`, `${base}/resolve/${revision}/ae.safetensors?download=true&token=x`, `${base}/blob/${revision}/ae.safetensors?download=true`,
    `${base}/blob/${revision}/../../x`, `${base}/blob/${revision}/%2e%2e/x`, `${base}/blob/${revision}/a%2Fb`, `${base}/blob/${revision}/a%5Cb`, `${base}/blob/${revision}/%ZZ`, `${base}/blob/${revision}/a#x`, `${base}/blob/${revision}/`,
    `${base}/tree/${revision}/x`, `${base}/`, `${base}?x=1`, `https://user:pass@huggingface.co/${repo}`, `https://huggingface.co:444/${repo}`, `https://huggingface.co.evil.example/${repo}`, `https://evil.example/huggingface.co/${repo}`, `http://huggingface.co/${repo}`, `https://hf.co/${repo}`,
    "https://huggingface.co/login?next=https://evil.example", "https://huggingface.co/settings", "https://huggingface.co/settings/tokens/", "https://huggingface.co/settings/tokens?x=1", "https://huggingface.co/settings/tokens/new", "https://huggingface.co/login/x", "javascript:alert(1)", "",
  ])("aren't opened when they are %s", (url) => expect(isModelPage(url)).toBe(false));

  const ask = async (body: unknown, open = async (url: string) => void opened.push(url)) =>
    openHubLink(new Request("http://x/", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }), open);
  let opened: string[];
  beforeEach(() => void (opened = []));

  it("are only opened for the studio's own page", () => {
    const page = { origin: "azulejo://studio", parent: null };
    expect(mayAskShell(page.origin, page, true)).toBe(true);
    for (const sender of [null, undefined, { ...page, origin: "null" }, { ...page, origin: "azulejo://studio.evil" }, { ...page, origin: "https://evil.example" }, { ...page, parent: page }]) expect(mayAskShell(page.origin, sender, true)).toBe(false);
    expect(mayAskShell(page.origin, page, false)).toBe(false);
  });

  it("open once in the browser, and never an address from the page", async () => {
    expect((await ask(good)).status).toBe(204);
    expect(opened).toEqual([`${base}/resolve/${revision}/ae.safetensors?download=true`]);
    for (const body of ["", "nonsense", { url: "https://evil.example" }, { ...good, path: "../x" }, { ...good, revision: "main" }]) expect((await ask(body)).status).toBe(400);
    expect(opened).toHaveLength(1);
    expect((await ask({ ...good, url: "https://evil.example", token: "secret" })).status).toBe(204);
    expect(opened[1]).toBe(opened[0]);
  });

  it("say so when no browser opens", async () => {
    const answer = await ask(good, () => Promise.reject(new Error("no browser at /home/someone")));
    expect(answer.status).toBe(502);
    expect(await answer.json()).toEqual({ error: expect.stringMatching(/couldn’t be opened. Copy the link/) });
  });
});

describe("finding models", () => {
  it("searches with pages", async () => {
    const { hub: client } = start();
    const page = await client.search({ query: "vase", family: "sdxl", sort: "updated", cursor: null });
    expect(page).toMatchObject({ results: [{ id: "maker/vases", likely: true }, { id: "other/vase-two" }], next: null });
    const all = await client.search({ query: "", family: null, sort: null, cursor: null });
    expect(all.next).toBe("2");
    expect((await client.search({ query: "", family: null, sort: null, cursor: all.next })).results).toHaveLength(1);
    expect(hub.calls[0].path).toMatch(/filter=text-to-image%2Cdiffusers%3AStableDiffusionXLPipeline.*sort=lastModified/);
  });

  it("says for every file whether it can run, and why not", async () => {
    const repo = await start().hub.open(`${"https://huggingface.co/"}maker/vases`);
    expect(repo).toMatchObject({ revision: SHA, license: "openrail++", gated: false, access: true });
    const files = Object.fromEntries(repo.files.map((file) => [file.path, [file.state, file.kind ?? file.note]]));
    expect(files["vase_xl.safetensors"]).toEqual(["ready", "Stable Diffusion XL"]);
    expect(files["vase_LCM.safetensors"]).toEqual(["ready", "Stable Diffusion 1.x LCM"]);
    for (const [file, reason] of [["style-lora.safetensors", /LoRA/], ["inpaint.safetensors", /inpainting/], ["old.ckpt", /can contain programs/], ["unet/diffusion_pytorch_model.safetensors", /Diffusers folder/], ["big-00001-of-00002.safetensors", /split model/]] as const) expect(files[file]).toEqual(["blocked", expect.stringMatching(reason)]);
    expect(files["README.md"]).toBeUndefined();
  });

  it("explains access, with and without a token", async () => {
    expect(await start().hub.open("maker/locked")).toMatchObject({ gated: true, access: false, files: [{ state: "blocked", note: expect.stringMatching(/Needs access/) }] });
    expect(await start(hub.token).hub.open("maker/locked")).toMatchObject({ gated: true, access: true, files: [{ state: "ready" }] });
    expect(hub.storage.requests.every(({ authorization }) => authorization === undefined)).toBe(true);
    await expect(start().hub.open("no/such")).rejects.toThrow(/doesn't exist/);
  });

  it("explains being offline", async () => {
    hub.stop();
    await expect(start().hub.open("maker/vases")).rejects.toThrow(/can't be reached/);
  });
});

describe("downloading a model", () => {
  const file = "vase_xl.safetensors";

  it("plans first, then downloads the exact commit and offers the model", async () => {
    const local = start();
    const plan = await local.plan("maker/vases", file);
    expect(plan).toMatchObject({ revision: SHA, problem: null, existing: null, target: path.join(folder, "maker--vases", file) });
    expect(existsSync(folder)).toBe(false); // looking creates nothing
    expect(local.downloads.view()).toEqual([]);
    await expect(local.download("maker/vases", file, "b".repeat(40), folder)).rejects.toThrow(/changed/);
    await local.download("maker/vases", file, SHA, folder);
    await expect(local.download("maker/vases", file, SHA, folder)).rejects.toThrow(/already/);
    await settled(local, "done");
    expect(local.registry.list()).toMatchObject([{ family: "sdxl", source: { repo: "maker/vases", revision: SHA, file } }]);
    expect(local.registry.selected).toBeNull(); // choosing it is up to the user
    expect(local.downloads.view()[0].model).toBe(local.registry.list()[0].id);
    expect((await local.plan("maker/vases", file)).existing).toBe(plan.target);
  });

  it("offers the same content that is already here, whatever its name", async () => {
    const mine = path.join(root, "home/Fooocus/models/my model.safetensors");
    fakeCheckpoint(mine);
    writeFileSync(mine, hub.repos[0].files[file] as Buffer);
    const local = start();
    expect((await local.plan("maker/vases", file)).existing).toBe(mine);
    await expect(local.download("maker/vases", file, SHA, folder)).rejects.toThrow(/already on your computer/);
    await local.useExisting("maker/vases", file);
    expect(local.registry.list()).toMatchObject([{ path: mine, source: { repo: "maker/vases" } }]);
    expect(local.registry.selected).toBe(local.registry.list()[0].id);
  });

  it("refuses files that can't run or don't fit", async () => {
    const local = start();
    await expect(local.download("maker/vases", "inpaint.safetensors", SHA, folder)).rejects.toThrow(/inpainting/);
    await expect(local.download("maker/vases", "nope.safetensors", SHA, folder)).rejects.toThrow(/isn't in the repository/);
    free = 1e9;
    expect((await local.plan("maker/vases", file)).problem).toMatch(/enough space/);
    await expect(local.download("maker/vases", file, SHA, folder)).rejects.toThrow(/enough space/);
    expect(hub.storage.requests.every(({ range }) => range !== undefined)).toBe(true); // only headers were read
  });

  it("pauses, survives a restart without starting by itself, resumes and cancels", async () => {
    const local = start();
    await local.hub.open("maker/vases");
    hub.behave(file, { hold: 1000 });
    await local.download("maker/vases", file, SHA, folder);
    await vi.waitFor(() => expect(local.downloads.view()[0].received).toBe(1000));
    await local.close();
    const requests = hub.storage.requests.length;
    const again = start();
    expect(again.downloads.view()[0]).toMatchObject({ status: "paused", received: 1000 });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(hub.storage.requests).toHaveLength(requests);
    hub.behave(file, {});
    again.downloads.resume(again.downloads.view()[0].id);
    await settled(again, "done");
    expect(hub.storage.requests.at(-1)!.range).toBe("bytes=1000-");

    await again.hub.open("other/vase-two");
    hub.behave("a.safetensors", { hold: 10 });
    await again.download("other/vase-two", "a.safetensors", SHA, folder);
    await vi.waitFor(() => expect(parts()).toHaveLength(1));
    await again.downloads.cancel(again.downloads.view()[1].id);
    expect(parts()).toEqual([]);
    expect(again.downloads.view()).toHaveLength(1);
  });

  it("deletes a file with the wrong checksum", async () => {
    const local = start();
    await local.hub.open("maker/vases");
    hub.behave(file, { corrupt: true });
    await local.download("maker/vases", file, SHA, folder);
    await settled(local, "failed");
    expect(local.downloads.view()[0].message).toMatch(/checksum/);
    expect(parts()).toEqual([]);
    expect(local.registry.list()).toEqual([]);
    expect(existsSync(path.join(folder, "maker--vases", file))).toBe(false);
  });
});

describe("installing a checkpoint in the chosen folder", () => {
  const file = "vase_xl.safetensors";
  const bytes = () => hub.repos[0].files[file] as Buffer;
  const put = (name: string, content: Buffer | string) => {
    const at = path.join(root, name);
    mkdirSync(path.dirname(at), { recursive: true });
    writeFileSync(at, content);
    return at;
  };
  const install = async (local: LocalAi) => {
    await local.hub.open("maker/vases");
    await local.download("maker/vases", file, SHA, folder);
  };
  const models = (saved: object) => put("data/models/models.json", JSON.stringify({ device: "auto", models: [], ...saved }));

  it("starts one transfer for two requests at once", async () => {
    const local = start();
    hub.behave(file, {});
    const answers = await Promise.allSettled([local.download("maker/vases", file, SHA, folder), local.download("maker/vases", file, SHA, folder)]);
    expect(answers.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(local.downloads.view()).toHaveLength(1);
    await settled(local, "done");
    expect(local.registry.list()).toHaveLength(1);
  });

  it("finds the same content in folders the user added, without a scan, and lists it once", async () => {
    const local = start();
    const mine = put("Drive/Other/renamed.safetensors", bytes());
    put("Drive/Other/same size.safetensors", Buffer.alloc(bytes().length, 1));
    local.addFolder(path.dirname(mine));
    expect((await local.plan("maker/vases", file)).existing).toBe(mine);
    await local.useExisting("maker/vases", file);
    await local.useExisting("maker/vases", file);
    expect(local.registry.list()).toMatchObject([{ path: mine, name: "renamed" }]);
    expect(existsSync(folder)).toBe(false);
  });

  it("leaves an unrelated file with the same name alone", async () => {
    const local = start();
    const other = put("Drive/Models/maker--vases/vase_xl.safetensors", "mine");
    const plan = await local.plan("maker/vases", file);
    const target = path.join(folder, "maker--vases", `vase_xl-${sha256(bytes()).slice(0, 8)}.safetensors`);
    expect(plan).toMatchObject({ conflict: file, target, problem: null });
    await install(local);
    await settled(local, "done");
    expect(readFileSync(other, "utf8")).toBe("mine");
    expect(readFileSync(target).equals(bytes())).toBe(true);
    expect(local.registry.list()).toMatchObject([{ path: target }]);
  });

  it("doesn't replace a file that appears during the download", async () => {
    const local = start();
    await local.hub.open("maker/vases");
    hub.behave(file, { hold: 1000 });
    await install(local);
    await vi.waitFor(() => expect(local.downloads.view()[0].received).toBe(1000));
    const { id, target } = local.downloads.view()[0];
    await local.downloads.pause(id);
    writeFileSync(target, "mine");
    hub.behave(file, {});
    local.downloads.resume(id);
    await settled(local, "failed");
    expect(local.downloads.view()[0].message).toMatch(/already a file/);
    expect(readFileSync(target, "utf8")).toBe("mine");
    expect(local.registry.list()).toEqual([]);
    rmSync(target);
    local.downloads.resume(id);
    await settled(local, "done");
  });

  it("publishes in one step, and tidies up where it can't", () => {
    const [part, target] = [put("p/.x.part", "new"), path.join(root, "p/x")];
    writeFileSync(target, "old");
    expect(() => publish(part, target)).toThrow(/already a file/);
    expect(readFileSync(target, "utf8")).toBe("old");
    rmSync(target);
    publish(part, target);
    expect(readFileSync(target, "utf8")).toBe("new");
    expect(existsSync(part)).toBe(false);
    expect(() => publish(path.join(root, "p/none"), path.join(root, "p/y"))).toThrow();
    expect(existsSync(path.join(root, "p/y"))).toBe(false);
  });

  it("never saves in place of a drive that isn't connected", async () => {
    const missing = "/media/azulejo-no-such-drive/Models";
    const local = start(null, missing);
    expect((await local.view()).modelFolder).toMatchObject({ path: missing, writable: false, problem: expect.stringMatching(/isn't connected/) });
    expect(await local.plan("maker/vases", file)).toMatchObject({ problem: expect.stringMatching(/isn't connected/), importable: true });
    await expect(local.download("maker/vases", file, SHA, missing)).rejects.toThrow(/isn't connected/);
    expect(() => local.chooseModelFolder(missing)).toThrow(/isn't connected/);
    expect(existsSync("/media/azulejo-no-such-drive")).toBe(false);

    const chosen = path.join(root, "Drive 2/Models");
    local.chooseModelFolder(chosen);
    await expect(local.download("maker/vases", file, SHA, missing)).rejects.toThrow(/destination changed/);
    hub.behave(file, { hold: 1000 });
    await local.download("maker/vases", file, SHA, chosen);
    await vi.waitFor(() => expect(local.downloads.view()[0].received).toBe(1000));
    await local.close();
    rmSync(path.join(root, "Drive 2"), { recursive: true }); // unplugged
    hub.behave(file, {});
    const again = start(null, missing);
    expect((await again.view()).modelFolder.problem).toMatch(/isn't available/);
    expect(() => again.downloads.resume(again.downloads.view()[0].id)).toThrow(/isn't available/);
    await expect(again.download("maker/vases", file, SHA, chosen)).rejects.toThrow(/isn't available/);
    expect(existsSync(path.join(root, "Drive 2"))).toBe(false);
  });

  it.runIf(onRoot(tmpdir()))("notices when a folder is now on the system's own disk", async () => {
    mkdirSync(folder, { recursive: true });
    models({ checkpoints: { path: folder, root: false } });
    const local = start();
    expect((await local.plan("maker/vases", file)).problem).toMatch(/isn't connected/);
  });

  it("keeps checkpoints out of the LoRAs folder, also after an upgrade", async () => {
    const loras = path.join(root, "Drive/LoRAs");
    mkdirSync(loras, { recursive: true });
    models({ downloads: loras });
    const local = start();
    expect(local.registry.downloads).toBe(loras);
    expect((await local.plan("maker/vases", file)).folder).toBe(folder);
    for (const bad of [loras, path.join(loras, "checkpoints"), path.join(root, "Drive/Adapters/x")]) expect(() => local.chooseModelFolder(bad)).toThrow(/is for LoRAs/);
    symlinkSync(loras, path.join(root, "Drive/link"));
    expect(() => local.chooseModelFolder(path.join(root, "Drive/link"))).toThrow(/is for LoRAs/);
    expect(local.registry.checkpoints).toBeNull();

    const both = path.join(root, "Drive/Everything");
    mkdirSync(both);
    models({ downloads: both });
    expect((await start().plan("maker/vases", file)).folder).toBe(both);
  });

  it("says when a folder can't be written to", async () => {
    mkdirSync(folder, { recursive: true });
    chmodSync(folder, 0o500);
    expect((await start().plan("maker/vases", file)).problem).toMatch(/can't be written to/);
    chmodSync(folder, 0o700);
  });

  it("continues after broken connections, and checks what a server sends for the rest", async () => {
    const local = start();
    await local.hub.open("maker/vases");
    hub.behave(file, { cut: { after: 1000, times: 1 } });
    await install(local);
    await settled(local, "done");
    expect(hub.storage.requests.at(-1)!.range).toBe("bytes=1000-");

    for (const [range, status] of [["ignored", "done"], ["wrong", "failed"]] as const) {
      const [each] = local.downloads.view();
      local.registry.remove(local.registry.list()[0].id);
      rmSync(each.target);
      await local.downloads.cancel(each.id);
      hub.behave(file, { hold: 1000 });
      await install(local);
      await vi.waitFor(() => expect(local.downloads.view()[0].received).toBe(1000));
      await local.downloads.pause(local.downloads.view()[0].id);
      hub.behave(file, { range });
      local.downloads.resume(local.downloads.view()[0].id);
      await settled(local, status);
    }
    expect(local.downloads.view()[0]).toMatchObject({ received: 1000, message: expect.stringMatching(/wrong size/) });
    expect(local.registry.list()).toEqual([]);
  });

  it("explains refused access, and never saves a web page", async () => {
    const local = start(hub.token);
    await local.hub.open("maker/locked");
    hub.token = "revoked";
    await local.download("maker/locked", "model.safetensors", SHA, folder);
    await settled(local, "failed");
    expect(local.downloads.view()[0].message).toMatch(/doesn't allow access.*connect your account/);
    await local.downloads.cancel(local.downloads.view()[0].id);
    await local.hub.open("maker/vases");
    hub.behave(file, { page: true });
    await install(local);
    await settled(local, "failed");
    expect(local.downloads.view()[0].message).toMatch(/web page/);
    expect(parts()).toEqual([]);
    expect(hub.storage.requests.every(({ authorization }) => authorization === undefined)).toBe(true);
  });

  it("imports a file from the browser, where it is or as a copy", async () => {
    const local = start();
    const mine = put("home/Downloads/vase (1).safetensors", bytes());
    const check = (picked: string) => local.checkImport("maker/vases", file, SHA, picked);
    await expect(check(put("half.safetensors", bytes().subarray(0, 900)))).rejects.toThrow(/isn't complete/);
    await expect(check(put("x.safetensors", Buffer.alloc(bytes().length)))).rejects.toThrow(/checksum/);
    await expect(check(put("vase.crdownload", bytes()))).rejects.toThrow(/\.safetensors/);
    await expect(check(path.join(root, "nothing.safetensors"))).rejects.toThrow(/can't be found/);
    await expect(local.checkImport("maker/vases", "inpaint.safetensors", SHA, mine)).rejects.toThrow(/inpainting/);
    await expect(local.finishImport(undefined, "here", folder)).rejects.toThrow(/again/);

    let offer = await check(mine);
    expect(local.registry.list()).toEqual([]);
    await local.finishImport(offer.id, "copy", folder);
    await settled(local, "done");
    const target = path.join(folder, "maker--vases", file);
    expect(local.downloads.view()[0]).toMatchObject({ from: mine, target });
    expect(readFileSync(target).equals(bytes()) && readFileSync(mine).equals(bytes())).toBe(true);
    expect(hub.storage.requests.every(({ range }) => range)).toBe(true); // only the header
    expect(local.registry.selected).toBeNull();

    local.registry.remove(local.registry.list()[0].id);
    rmSync(target);
    offer = await check(mine);
    await local.finishImport(offer.id, "here", folder);
    expect(local.registry.list()).toMatchObject([{ path: mine, source: { repo: "maker/vases", revision: SHA, file } }]);
    expect(local.registry.selected).toBe(local.registry.list()[0].id);
    await expect(local.finishImport(offer.id, "here", folder)).rejects.toThrow(/again/);
  });

  it("can continue a copy, but only of the same content", async () => {
    const local = start();
    const mine = put("home/Downloads/vase.safetensors", bytes());
    const begin = async () => {
      await local.finishImport((await local.checkImport("maker/vases", file, SHA, mine)).id, "copy", folder);
      const { id, target } = local.downloads.view()[0];
      await local.downloads.pause(id);
      writeFileSync(path.join(path.dirname(target), `.${id}.part`), bytes().subarray(0, 1000));
      return id;
    };
    const id = await begin();
    writeFileSync(mine, Buffer.alloc(bytes().length, 3));
    local.downloads.resume(id);
    await settled(local, "failed");
    expect(local.downloads.view()[0].message).toMatch(/checksum/);
    writeFileSync(mine, bytes());
    local.downloads.resume(id);
    await settled(local, "done");
    await local.downloads.cancel(id);
    local.registry.remove(local.registry.list()[0].id);
    rmSync(path.join(folder, "maker--vases", file));
    local.downloads.resume(await begin());
    await settled(local, "done");
    expect(readFileSync(mine).equals(bytes())).toBe(true);
  });

  it("lists a model once when it was imported while it was still downloading", async () => {
    const local = start();
    await local.hub.open("maker/vases");
    hub.behave(file, { hold: 1000 });
    await install(local);
    const mine = put("home/Downloads/vase.safetensors", bytes());
    await local.finishImport((await local.checkImport("maker/vases", file, SHA, mine)).id, "here", folder);
    const { id } = local.downloads.view()[0];
    await local.downloads.pause(id);
    hub.behave(file, {});
    local.downloads.resume(id);
    await settled(local, "done");
    expect(local.registry.list()).toMatchObject([{ path: mine }]);
    expect(local.downloads.view()[0].model).toBe(local.registry.list()[0].id);
  });
});

describe("models on Hugging Face", () => {
  const [base, turbo, sd15, dream, flux] = RECOMMENDED;
  const publish = (each: Recommended, bytes: Buffer, gated?: "auto") => hub.repos.push({ id: each.repo, sha: SHA, ...(gated && { gated }), files: { [each.file]: bytes, "other.safetensors": checkpoint(`other ${each.name}`) } });
  const statuses = (local: LocalAi) => Object.fromEntries(local.downloads.view().map(({ file, status }) => [file, status]));
  const place = (each: Recommended) => path.join(folder, each.repo.replace("/", "--"), each.file);
  const mine = () => path.join(root, "home/Fooocus/models/dream.safetensors");
  const contentOf = (each: Recommended) => hub.repos.find(({ id }) => id === each.repo)!.files[each.file] as Buffer;
  /** Looks for models, and answers with the list. */
  const look = async (local: LocalAi, request: object = { refresh: true }) => {
    local.lookForModels(request);
    expect(local.modelCatalog().working).not.toBeNull();
    await local.models.settled();
    await local.compared();
    return local.modelCatalog();
  };
  const suggested = async (local: LocalAi) => (await look(local)).items.filter(({ recommended, state, existing }) => recommended && state === "ready" && !existing);
  const named = (local: LocalAi, repo: string) => local.modelCatalog().items.find((item) => item.repo === repo);

  beforeEach(() => {
    hub.repos = [];
    // The base model has its own worker, which is tested elsewhere, so its repository is missing here.
    for (const each of [turbo, sd15, dream]) publish(each, checkpoint(each.name, each === turbo ? TENSORS.sdxl : TENSORS.sd1));
    publish(flux, checkpoint("flux"), "auto");
  });

  it("start with the suggested ones, without starting or creating anything", async () => {
    fakeCheckpoint(mine());
    writeFileSync(mine(), contentOf(dream));
    const local = start();
    expect(local.modelCatalog()).toEqual({ items: [], refreshedAt: null, working: null, comparing: false, message: null });
    const { items, refreshedAt, message } = await look(local);
    expect([refreshedAt !== null, message]).toEqual([true, null]);
    const known = [turbo, sd15, dream, flux].map(({ repo }) => items.find((item) => item.repo === repo)!);
    expect(known.map(({ name, file, state, existing }) => [name, file, state, existing])).toEqual([[turbo.name, turbo.file, "ready", null], [sd15.name, sd15.file, "ready", null], [dream.name, dream.file, "ready", mine()], [flux.name, flux.file, "access", null]]);
    expect(items.some(({ repo }) => repo === base.repo)).toBe(false);
    expect(known[0]).toMatchObject({ license: "openrail++", revision: SHA, reason: null, kind: "Stable Diffusion XL Turbo", family: "sdxl", variant: "turbo-merge", recommended: true });
    expect(known[3].reason).toMatch(/Needs access/);
    // Only the first bytes of the chosen files were read.
    expect(hub.storage.requests).toHaveLength(3);
    expect(hub.storage.requests.every(({ range }) => range)).toBe(true);
    expect(existsSync(folder)).toBe(false);
    expect(local.downloads.view()).toEqual([]);
    // A restart still knows what is here.
    await local.close();
    const again = start();
    again.modelCatalog();
    await again.compared();
    expect(named(again, dream.repo)!.existing).toBe(mine());
  });

  it("go beyond the suggested ones, page by page, and are remembered", async () => {
    for (let at = 0; at < 9; at++) hub.repos.push({ id: `maker/tile-${"abcdefghi"[at]}`, sha: SHA, files: { "tile.safetensors": checkpoint(`tile ${at}`, TENSORS.sd1) } });
    const local = start();
    const first = (await look(local)).items.length;
    const { items, message } = await look(local, {});
    expect(items.length).toBeGreaterThan(first);
    expect(message).toBe(`Found ${items.length - first} more models.`);
    for (let round = 0; round < 3; round++) await look(local, {});
    expect(local.modelCatalog().items.filter(({ repo }) => repo.startsWith("maker/tile"))).toHaveLength(9);
    expect((await look(local, {})).message).toMatch(/^Nothing new/);

    // Nothing is asked again when the app starts, and the same file isn't read twice.
    const count = local.modelCatalog().items.length;
    await local.close();
    const [calls, reads] = [hub.calls.length, hub.storage.requests.length];
    const again = start();
    expect(again.modelCatalog().items).toHaveLength(count);
    expect(hub.calls).toHaveLength(calls);
    await look(again);
    expect(hub.storage.requests).toHaveLength(reads);
  });

  it("are checked one by one, whatever their family is", async () => {
    const { "model.diffusion_model.input_blocks.1.1.transformer_blocks.0.attn2.to_k.weight": _, ...rest } = TENSORS.sd1;
    void _;
    const files: Record<string, [string, Buffer, string[]?]> = {
      "SG161222/RealVisXL_V5.0": ["RealVisXL_V5.0_fp16.safetensors", checkpoint("realvis")],
      "playgroundai/playground-v2-1024px-aesthetic": ["playground-v2.fp16.safetensors", checkpoint("pg2", { ...TENSORS.sdxl, "denoiser.sigmas": [1000] })],
      "playgroundai/playground-v2.5-1024px-aesthetic": ["playground-v2.5.safetensors", checkpoint("pg25", { ...TENSORS.sdxl, edm_mean: [4], edm_std: [4] })],
      "maker/stable-diffusion-2-1": ["v2-1_768.safetensors", checkpoint("sd2", { ...rest, "model.diffusion_model.input_blocks.1.1.transformer_blocks.0.attn2.to_k.weight": [320, 1024] })],
      "segmind/SSD-1B": ["SSD-1B.safetensors", checkpoint("ssd", { ...TENSORS.sdxl, "model.diffusion_model.input_blocks.7.1.norm.weight": [1] })],
      "maker/animagine-vpred": ["animagine-vpred.safetensors", checkpoint("vp")],
      "maker/for-adults": ["for-adults.safetensors", checkpoint("adult"), ["not-for-all-audiences"]],
    };
    for (const [id, [file, bytes, tags]] of Object.entries(files)) hub.repos.push({ id, sha: SHA, tags, files: { [file]: bytes } });
    const local = start();
    await look(local, { repos: Object.keys(files) });
    const state = (repo: string) => [named(local, repo)?.state, named(local, repo)?.variant ?? named(local, repo)?.reason];
    expect(state("SG161222/RealVisXL_V5.0")).toEqual(["ready", "standard"]);
    expect(state("playgroundai/playground-v2-1024px-aesthetic")).toEqual(["ready", "standard"]);
    expect(state("playgroundai/playground-v2.5-1024px-aesthetic")).toEqual(["blocked", expect.stringMatching(/EDM/)]);
    expect(state("maker/stable-diffusion-2-1")).toEqual(["blocked", expect.stringMatching(/Stable Diffusion 2\.x/)]);
    expect(state("segmind/SSD-1B")).toEqual(["blocked", expect.stringMatching(/cut-down/)]);
    expect(state("maker/animagine-vpred")).toEqual(["blocked", expect.stringMatching(/v-prediction/)]);
    expect(named(local, "maker/for-adults")).toBeUndefined();
    expect(named(local, "SG161222/RealVisXL_V5.0")!.styles).toEqual(["photo"]);
    // One that can't run isn't started, whatever the page sends.
    await expect(local.downloadModels([named(local, "segmind/SSD-1B")], folder)).rejects.toThrow(/can't be downloaded/);
    expect(local.downloads.view()).toEqual([]);
  });

  it("choose one file per model, the newest version, and recognize copies", async () => {
    const v9 = checkpoint("v9");
    hub.repos.push(
      { id: "maker/Tiger-XL-v8", sha: SHA, downloads: 900, files: { "tiger_v8.safetensors": checkpoint("v8") } },
      { id: "maker/Tiger-XL-v9", sha: SHA, downloads: 500, files: { "tiger_v9.safetensors": checkpoint("v9 full"), "tiger_v9_fp16.safetensors": v9, "tiger_v9_inpainting.safetensors": checkpoint("in"), "vae.safetensors": checkpoint("vae") } },
      { id: "copier/tigers", sha: SHA, downloads: 5, files: { "t.safetensors": v9 } },
    );
    const local = start();
    await look(local, { repos: ["maker/Tiger-XL-v8", "maker/Tiger-XL-v9", "copier/tigers"] });
    expect(named(local, "maker/Tiger-XL-v9")).toMatchObject({ file: "tiger_v9_fp16.safetensors", alternative: null, name: "Tiger XL v9" });
    expect(named(local, "maker/Tiger-XL-v8")!.alternative).toMatch(/Another version of Tiger XL v9/);
    const copies = local.modelCatalog().items.filter(({ sha256: hash }) => hash === sha256(v9));
    expect(copies.filter(({ alternative }) => alternative === null)).toHaveLength(1);
    // Approving both copies downloads the content once.
    await local.downloadModels(copies, folder);
    expect(local.downloads.view()).toHaveLength(1);
  });

  it("can be added while others download, and never start twice", async () => {
    const local = start();
    const [first, ...others] = await suggested(local);
    hub.behave(first.file, { hold: 1000 });
    await local.downloadModels([first], folder);
    await vi.waitFor(() => expect(local.downloads.view()[0].received).toBe(1000));
    await Promise.all([local.downloadModels([first, ...others], folder), local.downloadModels(others, folder)]);
    await vi.waitFor(() => expect(statuses(local)).toEqual({ [turbo.file]: "downloading", [sd15.file]: "done", [dream.file]: "done" }), 5000);
    expect(local.registry.list()).toHaveLength(2);
  });

  it("go on when one fails, and use what is already here in place", async () => {
    fakeCheckpoint(mine());
    writeFileSync(mine(), contentOf(dream));
    const local = start();
    const { items } = await look(local);
    hub.behave(turbo.file, { corrupt: true });
    const approved = items.filter(({ state }) => state === "ready");
    await Promise.all([local.downloadModels(approved, folder), local.downloadModels(approved, folder)]);
    await vi.waitFor(() => expect(statuses(local)).toEqual({ [turbo.file]: "failed", [sd15.file]: "done" }), 5000);
    expect(local.registry.list().map((model) => model.path).sort()).toEqual([mine(), place(sd15)].sort());
    expect(local.registry.selected).toBeNull();
    expect(parts()).toEqual([]);
    hub.behave(turbo.file, {});
    await local.downloads.all("resume");
    await vi.waitFor(() => expect(statuses(local)[turbo.file]).toBe("done"), 5000);
    expect(local.registry.list()).toHaveLength(3);
  });

  it("go on when the server refuses the first", async () => {
    const local = start(hub.token);
    const items = await suggested(local);
    const refused = items.find(({ name }) => name === flux.name)!;
    hub.token = "revoked";
    await local.downloadModels([refused, ...items.filter((each) => each !== refused)], folder);
    await vi.waitFor(() => expect(statuses(local)).toEqual({ [flux.file]: "failed", [turbo.file]: "done", [sd15.file]: "done", [dream.file]: "done" }), 5000);
  });

  it("run as many at once as the user chose, also after a restart", async () => {
    const local = start();
    const items = await suggested(local);
    for (const each of [turbo, sd15, dream]) hub.behave(each.file, { hold: 1000 });
    const receiving = (from: LocalAi) => from.downloads.view().filter(({ received }) => received === 1000).length;
    local.chooseAtOnce(1);
    await local.downloadModels(items, folder);
    await vi.waitFor(() => expect(receiving(local)).toBe(1));
    expect(Object.values(statuses(local)).sort()).toEqual(["downloading", "queued", "queued"]);
    local.chooseAtOnce(3);
    await vi.waitFor(() => expect(receiving(local)).toBe(3));
    for (const wrong of [0, 5, 1.5, "2", null]) expect(() => local.chooseAtOnce(wrong)).toThrow(/from 1 to 4/);
    await local.close();
    expect(start().registry.atOnce).toBe(3);
  });

  it("continue by themselves after a restart, from where they were, unless paused or canceled", async () => {
    const local = start();
    const items = await suggested(local);
    for (const each of [turbo, sd15, dream]) hub.behave(each.file, { hold: 1000 });
    await local.downloadModels(items, folder);
    await vi.waitFor(() => expect(local.downloads.view().filter(({ received }) => received === 1000)).toHaveLength(2)); // two at a time
    const [, second, third] = local.downloads.view();
    await local.downloads.pause(second.id);
    await vi.waitFor(() => expect(local.downloads.view()[2].received).toBe(1000));
    await local.close();
    for (const each of [turbo, sd15, dream]) hub.behave(each.file, {});
    const again = start();
    await vi.waitFor(() => expect(statuses(again)).toMatchObject({ [second.file]: "paused", [third.file]: "done" }), 5000);
    await vi.waitFor(() => expect(Object.values(statuses(again)).filter((status) => status === "done")).toHaveLength(2), 5000);
    expect(hub.storage.requests.slice(-2).map(({ range }) => range)).toEqual(["bytes=1000-", "bytes=1000-"]);
    await again.downloads.all("cancel");
    expect(parts()).toEqual([]);
    expect(Object.keys(statuses(again))).not.toContain(second.file);
  });

  it("start nothing unless everything is still as it was approved", async () => {
    const local = start();
    const items = await suggested(local);
    for (const [approved, where, why] of [
      [[], folder, /at least one/], [null, folder, /at least one/], [[...items, { ...items[0], repo: "maker/vases", file: "vase_xl.safetensors" }], folder, /isn't in the list/], [[null], folder, /isn't in the list/],
      [[items[0], { ...items[1], size: 5 }], folder, /changed on Hugging Face/], [[items[0], { ...items[1], revision: "b".repeat(40) }], folder, /changed on Hugging Face/], [items, path.join(root, "elsewhere"), /destination changed/],
      [[named(local, flux.repo)], folder, /can't be downloaded.*Needs access/],
    ] as const) await expect(local.downloadModels(approved, where)).rejects.toThrow(why);
    free = 1e9 + items[0].size + 10; // enough for one, not for all
    await expect(local.downloadModels(items, folder)).rejects.toThrow(/enough space/);
    expect(local.downloads.view()).toEqual([]);
    expect(parts()).toEqual([]);
  });

  it("become available when an account with access is connected", async () => {
    const local = start();
    await look(local);
    expect(named(local, flux.repo)!.state).toBe("access");
    await expect(local.checkHubToken("wrong-token")).rejects.toThrow(/didn't accept this token/);
    await local.checkHubToken(hub.token);
    expect(hub.calls.at(-1)!.authorization).toBe(`Bearer ${hub.token}`);
    expect(local.hub.hasToken).toBe(false); // checking keeps nothing
    await local.useHubToken(`${hub.token}\n`);
    expect(await local.hub.account()).toEqual({ name: "tester" });
    await look(local);
    expect(named(local, flux.repo)!.state).toBe("ready");
    await local.useHubToken("");
    expect(local.hub.hasToken).toBe(false);
    await look(local);
    expect(named(local, flux.repo)!.state).toBe("access");
    // The token never goes to where the files are stored, and isn't in what is saved.
    expect(hub.storage.requests.every(({ authorization }) => authorization === undefined)).toBe(true);
    expect(readFileSync(path.join(root, "data/models/hub-catalog.json"), "utf8")).not.toContain(hub.token);
  });

  it("keep what was found when Hugging Face can't be reached", async () => {
    const local = start();
    const { items } = await look(local);
    hub.stop();
    const { items: kept, message } = await look(local);
    expect(message).toMatch(/can't be reached/);
    expect(kept).toEqual(items);
  });
});
