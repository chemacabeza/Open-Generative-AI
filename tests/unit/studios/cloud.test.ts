import Database from "better-sqlite3";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error a build script without types
import { FRAME_NAMES, fileOf, studioCss } from "../../../scripts/studio-css.mjs";
import { sectionOf } from "@/lib/sections";
import { askerOf, languageOf, STUDIO_IDS, studioOf } from "@/lib/studios";
import { CloudProxy, type Accepted } from "@/lib/server/cloudProxy";
import { openDb } from "@/lib/server/db";
import { JobService } from "@/lib/server/jobService";
import { createMuapiProvider } from "@/lib/server/providers/muapi";
import { ImageStorage } from "@/lib/server/storage";
import { startFakeMuapi, TEST_KEY, type FakeMuapi } from "../../support/fakeMuapi";

const page = (path: string, init: RequestInit & { studio?: string } = {}) => new Request(`http://localhost${path}`, { ...init, headers: { "x-api-key": init.studio ?? "studio:layers", ...(init.body ? { "Content-Type": "application/json" } : {}) } });

describe("what the cloud studios ask of MuAPI", () => {
  let muapi: FakeMuapi;
  afterEach(() => muapi?.close());
  const start = async (key: string | null = TEST_KEY) => {
    muapi = await startFakeMuapi();
    const accepted: Accepted[] = [];
    return { accepted, proxy: new CloudProxy({ key, base: muapi.url, accepted: (what) => accepted.push(what) }) };
  };

  it("adds the key on the server and tells which job was accepted", async () => {
    const { proxy, accepted } = await start();
    const answer = await proxy.forward("v1", ["qwen-image-layered"], page("/api/v1/qwen-image-layered", { method: "POST", body: JSON.stringify({ prompt: "a boat" }) }));
    expect(await answer.json()).toMatchObject({ request_id: "req-1" });
    expect(muapi.seen.submissions).toEqual([{ path: "/api/v1/qwen-image-layered", body: { prompt: "a boat" }, key: TEST_KEY }]);
    expect(accepted).toEqual([{ studio: "layers", providerJobId: "req-1", endpoint: "qwen-image-layered", prompt: "a boat", credits: 3 }]);
  });

  it("sends nothing without a key", async () => {
    const { proxy } = await start(null);
    expect((await proxy.forward("v1", ["x"], page("/api/v1/x", { method: "POST", body: "{}" }))).status).toBe(401);
    expect(await proxy.read("agents", ["by-slug", "a"])).toBeNull();
    expect(muapi.seen.submissions).toEqual([]);
  });

  it.each([[["..", "admin"]], [["a/b"]], [["a?b"]], [["."]], [["a%2fb"]]])("refuses the address %j", async (segments) => {
    const { proxy } = await start();
    expect((await proxy.forward("v1", segments, page("/api/v1/x"))).status).toBe(400);
  });

  it("never shows the key in an error of MuAPI's", async () => {
    const { proxy, accepted } = await start();
    muapi.plan.submit = ["reject"];
    const answer = await proxy.forward("v1", ["x"], page("/api/v1/x", { method: "POST", body: "{}" }));
    const text = await answer.text();
    expect(answer.status).toBe(422);
    expect(text).toContain("[key removed]");
    expect(text).not.toContain(TEST_KEY);
    expect(accepted).toEqual([]);
  });

  it("sends a paid request once, even when its answer is lost", async () => {
    const { proxy } = await start();
    muapi.plan.submit = ["drop"];
    const answer = await proxy.forward("v1", ["x"], page("/api/v1/x", { method: "POST", body: "{}" }));
    expect(answer.status).toBe(502);
    expect((await answer.json()).error).toMatch(/may have started and been charged/);
    expect(muapi.seen.submissions).toHaveLength(1);
  });

  it("only hands files to storage that MuAPI uses", async () => {
    const { proxy } = await start();
    const form = new FormData();
    form.set("x-proxy-target-url", "http://127.0.0.1:1/steal");
    form.set("file", new Blob(["x"]), "a.png");
    expect((await proxy.upload(new Request("http://localhost/api/upload-binary", { method: "POST", body: form }))).status).toBe(400);
  });

  it("refuses an address that isn't encrypted", () => {
    expect(() => new CloudProxy({ key: "x", base: "http://example.com", accepted: vi.fn() })).toThrow(/HTTPS/);
  });

  it("follows an accepted job to its file, without submitting it", async () => {
    muapi = await startFakeMuapi();
    const folder = mkdtempSync(path.join(tmpdir(), "oga-adopt-"));
    const db = openDb(folder);
    let now = 1_000_000;
    const jobs = new JobService({ db, storage: new ImageStorage(folder), providers: { live: createMuapiProvider(TEST_KEY, muapi.url) }, now: () => now });
    jobs.adopt({ studio: "layers", providerJobId: "req-9", endpoint: "qwen-image-layered", prompt: "a boat", credits: 3 });
    now += 10_000;
    await jobs.tick();
    const [job] = jobs.list(5).jobs;
    expect(job).toMatchObject({ status: "completed", mode: "live", prompt: "a boat", costCredits: 3, providerJobId: "req-9" });
    expect(sectionOf(job)).toBe("image");
    expect(muapi.seen.submissions).toEqual([]);
    db.close();
    expect(new Database(path.join(folder, "azulejo.db"), { readonly: true }).pragma("integrity_check", { simple: true })).toBe("ok");
  });
});

describe("the studios' pages", () => {
  it("only say which studio asks", () => {
    for (const id of STUDIO_IDS) expect(studioOf(askerOf(id))).toBe(id);
    for (const other of [null, "", "studio:constructor", "sk-real-key", "studio:nothing"]) expect(studioOf(other)).toBeNull();
  });
  it("speak English unless another known language was chosen", () => {
    expect(["zh", "ar", "xx", "toString", undefined].map(languageOf)).toEqual(["zh", "ar", "en", "en", "en"]);
  });
  it.each(FRAME_NAMES as string[])("have current styles that stay in their frame: %s", async (name) => {
    const css = readFileSync(fileOf(name), "utf8");
    expect(css).toBe(await studioCss(name));
  });
});
