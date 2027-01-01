import { copyFileSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JobInput } from "@/lib/jobs";
import type { McpClient } from "@/lib/server/wan2gp/mcp";
import { localProviders, Wan2gp } from "@/lib/server/wan2gp/wan2gp";

const FAKE = path.join(import.meta.dirname, "fake-wan2gp", "wgp.py");
const temp = () => mkdtempSync(path.join(tmpdir(), "oga-wan-"));
/** A Wan2GP that has the files of one model, and knows another. Node plays the part of its Python. */
const install = () => {
  const dir = temp();
  copyFileSync(FAKE, path.join(dir, "wgp.py"));
  for (const each of ["defaults", "ckpts"]) mkdirSync(path.join(dir, each));
  writeFileSync(path.join(dir, "defaults/t2v_1.3B.json"), JSON.stringify({ model: { URLs: ["https://x/small.safetensors"] } }));
  writeFileSync(path.join(dir, "defaults/t2v_2_2.json"), JSON.stringify({ model: { URLs: ["https://x/large.safetensors"] } }));
  writeFileSync(path.join(dir, "ckpts/small.safetensors"), "");
  return dir;
};
const video = (prompt: string, tool = "video/wan2gp:wan21-t2v-1.3b", values = {}): JobInput => ({ mode: "local", model: tool, prompt, aspectRatio: "16:9", cloud: { tool, values: { aspect_ratio: "16:9", ...values }, files: {} } });
const uploads = { find: () => null };
let made: Wan2gp[] = [];
const create = (options: Partial<ConstructorParameters<typeof Wan2gp>[0]> = {}) => {
  const wan = new Wan2gp({ dataDir: temp(), uploads, ...options });
  made.push(wan);
  return wan;
};
afterEach(() => {
  for (const each of made) each.close();
  made = [];
});
const finished = (wan: Wan2gp, id: string) => vi.waitFor(async () => {
  const result = await wan.check(id);
  expect(["completed", "failed"]).toContain(result.state);
  return result;
}, 10_000);

describe("Wan2GP in its folder", () => {
  it("makes a video and gives the graphics card back", async () => {
    const onIdle = vi.fn();
    const wan = create({ onIdle });
    wan.configure({ dir: install(), python: process.execPath });
    const { providerJobId } = await wan.submit("", video("ok", undefined, { seed: 7 }));
    expect(wan.working).toBe(true);
    const result = await finished(wan, providerJobId);
    expect(result.state === "completed" && (await result.load()).toString()).toBe("fake video");
    await vi.waitFor(() => expect(onIdle).toHaveBeenCalled());
    expect(wan.working).toBe(false);
  });

  it("only offers models it knows, and asks before a download", async () => {
    const wan = create();
    expect((await wan.view()).problem).toMatch(/isn’t set up/);
    wan.configure({ dir: install(), python: process.execPath });
    const { tools, problem } = await wan.view();
    expect(problem).toBeNull();
    expect(tools.map(({ id, fields }) => [id, fields.some(({ key }) => key === "download")])).toEqual([["video/wan2gp:wan21-t2v-1.3b", false], ["video/wan2gp:wan22-t2v", true]]);
    await expect(wan.submit("", video("ok", "video/wan2gp:wan22-t2v"))).rejects.toThrow(/nothing was started/);
    const { providerJobId } = await wan.submit("", video("ok", "video/wan2gp:wan22-t2v", { download: true }));
    expect((await finished(wan, providerJobId)).state).toBe("completed");
  });

  it("explains a failure in one line", async () => {
    const wan = create();
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    wan.configure({ dir: install(), python: process.execPath });
    const { providerJobId } = await wan.submit("", video("fail"));
    expect(await finished(wan, providerJobId)).toEqual({ state: "failed", message: expect.stringMatching(/^GPU ran out of memory[^\n]*$/) });
    log.mockRestore();
  });

  it("waits for Fooocus, and leaves the card afterwards", async () => {
    let fooocus = true;
    const happened: string[] = [];
    const wan = create({ card: { take: async (_who, waiting) => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      if (fooocus) waiting?.("Waiting for Fooocus");
      else happened.push("took");
      return !fooocus;
    }, leave: () => void happened.push("left") } });
    wan.configure({ dir: install(), python: process.execPath });
    const first = await wan.submit("", video("ok"));
    const second = await wan.submit("", video("ok"));
    await vi.waitFor(async () => expect(await wan.check(first.providerJobId)).toEqual({ state: "queued", message: "Waiting for Fooocus" }));
    wan.cancel(first.providerJobId);
    await vi.waitFor(() => expect(happened).toContain("left"), 5000);
    expect(happened).not.toContain("took");
    fooocus = false;
    expect((await finished(wan, second.providerJobId)).state).toBe("completed");
    await vi.waitFor(() => expect(happened.slice(happened.indexOf("took"))).toEqual(["took", "left"]));
  });

  it("waits while something else uses the card, and can be canceled then", async () => {
    let busy = true;
    const wan = create({ busy: () => busy });
    wan.configure({ dir: install(), python: process.execPath });
    const first = await wan.submit("", video("ok"));
    const second = await wan.submit("", video("ok"));
    expect(await wan.check(first.providerJobId)).toMatchObject({ state: "queued", message: expect.stringMatching(/graphics card/) });
    wan.cancel(first.providerJobId);
    busy = false;
    expect((await finished(wan, second.providerJobId)).state).toBe("completed");
    expect((await wan.check(first.providerJobId)).state).toBe("failed");
  });

  it("stops the program when it is canceled", async () => {
    const wan = create();
    wan.configure({ dir: install(), python: process.execPath });
    const { providerJobId } = await wan.submit("", video("hang"));
    await vi.waitFor(async () => expect(await wan.check(providerJobId)).toMatchObject({ message: "Step 1 of 30." }), 10_000);
    wan.cancel(providerJobId);
    await vi.waitFor(() => expect(wan.working).toBe(false), 8000);
  });

  it("refuses a folder without Wan2GP and addresses that aren't safe", () => {
    const wan = create();
    expect(() => wan.configure({ dir: temp() })).toThrow(/wgp\.py not found/);
    expect(() => wan.configure({ dir: "relative" })).toThrow(/full path/);
    expect(() => wan.configure({ url: "http://example.com/mcp" })).toThrow(/https/);
    expect(() => wan.configure({ url: "file:///etc/passwd" })).toThrow(/https/);
    expect(() => wan.configure({ url: "https://me:secret@example.com" })).toThrow(/password/);
    for (const url of ["http://127.0.0.1:7866/mcp", "http://192.168.1.9:7866", "http://host.docker.internal:7866", "https://example.com/mcp"]) wan.configure({ url });
    expect(wan.config().url).toBe("https://example.com/mcp");
  });
});

it("Wan2GP on another computer uploads nothing it wasn't given, and doesn't hold this card", async () => {
  let let_go = () => {};
  const client: McpClient = {
    endpoint: "", probe: async () => ({ server: "WanGP", version: "1" }), modelAvailability: async () => "available", uploadImage: vi.fn(),
    download: async () => ({ filename: "../../x.mp4", bytes: Buffer.from("far video") }), cancel: vi.fn(async () => undefined),
    generate: async (_settings, options) => (options?.onJobId?.("j"), await new Promise<void>((resolve) => (let_go = resolve)), { media_id: "visual:1" }),
  };
  const dataDir = temp();
  const wan = create({ connect: () => client, busy: () => true, dataDir });
  wan.configure({ url: "http://gpu:7866" });
  const { providerJobId } = await wan.submit("", video("ok"));
  expect(wan.working).toBe(false);
  await vi.waitFor(() => expect(let_go.length).toBe(1));
  let_go();
  const result = await finished(wan, providerJobId);
  expect(result.state === "completed" && (await result.load()).toString()).toBe("far video");
  expect(client.uploadImage).not.toHaveBeenCalled();
  expect(existsSync(path.join(dataDir, "../../x.mp4"))).toBe(false);
});

it("Wan2GP as a server on this computer shares the card, until the server has stopped", async () => {
  const happened: string[] = [];
  let begun = () => {};
  const client: McpClient = {
    endpoint: "", probe: async () => ({ server: "WanGP", version: "1" }), modelAvailability: async () => "available", uploadImage: vi.fn(), download: vi.fn(),
    cancel: async () => { await new Promise((resolve) => setTimeout(resolve, 200)); happened.push("server stopped"); return undefined; },
    generate: async (_settings, options) => {
      options?.onJobId?.("j");
      happened.push("began");
      begun();
      return new Promise((_, reject) => options?.signal?.addEventListener("abort", () => reject(new Error("aborted"))));
    },
  };
  for (const url of ["http://host.docker.internal:7866/mcp", "http://127.0.0.1:7866/mcp", "http://localhost:7866/mcp"]) {
    happened.length = 0;
    const wan = create({ connect: () => client, card: { take: async () => (happened.push("took"), true), leave: () => void happened.push("left") } });
    wan.configure({ url });
    const began = new Promise<void>((resolve) => (begun = resolve));
    const { providerJobId } = await wan.submit("", video("ok"));
    expect(wan.working).toBe(true);
    await began;
    if (url.includes("localhost")) await wan.close(); // it waits for the same
    else wan.cancel(providerJobId);
    await vi.waitFor(() => expect(happened).toEqual(["took", "began", "server stopped", "left"]));
  }
});

it("stops waiting for Fooocus when it is closed, and never for a server that doesn't answer", async () => {
  let give: (taken: boolean) => void = () => {};
  const left = vi.fn(() => give(false));
  const wan = create({ card: { take: () => new Promise<boolean>((resolve) => (give = resolve)), leave: left } });
  wan.configure({ dir: install(), python: process.execPath });
  await wan.submit("", video("ok"));
  await wan.close();
  expect(left).toHaveBeenCalled();
  expect(wan.working).toBe(false);

  vi.useFakeTimers();
  try {
    const silent = create({ connect: () => ({ probe: async () => ({}), modelAvailability: async () => "available", generate: () => new Promise(() => {}), cancel: vi.fn() }) as unknown as McpClient });
    silent.configure({ url: "http://127.0.0.1:7867/mcp" });
    await silent.submit("", video("ok"));
    const closed = vi.fn();
    void silent.close().then(closed);
    await vi.advanceTimersByTimeAsync(11_000);
    expect(closed).toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it("keeps the card after an error until the server has really stopped", async () => {
  const left = vi.fn();
  let ended = () => {};
  const cancel = vi.fn(() => new Promise<void>((resolve) => (ended = resolve)));
  const client = {
    probe: async () => ({}), modelAvailability: async () => "available", cancel,
    generate: async (_settings: object, options: { onJobId: (id: string) => void }) => { options.onJobId("j"); throw new Error("no answer"); },
  } as unknown as McpClient;
  const wan = create({ connect: () => client, card: { take: async () => true, leave: left } });
  wan.configure({ url: "http://localhost:7867" });
  const { providerJobId } = await wan.submit("", video("ok"));
  await vi.waitFor(() => expect(cancel).toHaveBeenCalledWith("j", expect.anything()));
  expect(left).not.toHaveBeenCalled();
  ended();
  expect(await finished(wan, providerJobId)).toMatchObject({ state: "failed", message: "no answer" });
  expect(left).toHaveBeenCalledTimes(1);
});

it("doesn't take a name that only looks like this computer's address for it", async () => {
  const take = vi.fn(async () => true);
  const client = { probe: async () => ({}), modelAvailability: async () => "available", generate: () => new Promise(() => {}), cancel: vi.fn() } as unknown as McpClient;
  const wan = create({ connect: () => client, card: { take, leave: vi.fn() } });
  expect(() => wan.configure({ url: "http://127.example.com:7867" })).toThrow(/https/);
  wan.configure({ url: "https://127.example.com/mcp" });
  await wan.submit("", video("ok"));
  expect(wan.working).toBe(false);
  expect(take).not.toHaveBeenCalled();
});

it("keeps the card until a canceled program has ended", async () => {
  const left = vi.fn();
  const wan = create({ card: { take: async () => true, leave: left } });
  wan.configure({ dir: install(), python: process.execPath });
  const { providerJobId } = await wan.submit("", video("hang"));
  await vi.waitFor(async () => expect(await wan.check(providerJobId)).toMatchObject({ message: "Step 1 of 30." }), 10_000);
  wan.cancel(providerJobId);
  expect(left).not.toHaveBeenCalled();
  await wan.close();
  expect(left).toHaveBeenCalledTimes(1);
});

it("local jobs reach the engine that they are for", async () => {
  const engine = { submit: vi.fn(async () => ({ providerJobId: "local_1" })), check: vi.fn(async () => ({ state: "queued" as const })), cancel: vi.fn() };
  const wan = create();
  const both = localProviders(engine, wan);
  await both.submit("", { mode: "local", model: "m", prompt: "p", aspectRatio: "1:1" });
  await both.check("local_1");
  both.cancel!("local_1");
  expect([engine.submit, engine.check, engine.cancel].map((each) => each.mock.calls.length)).toEqual([1, 1, 1]);
  await expect(both.submit("", video("ok"))).rejects.toThrow(/set up/);
  expect(engine.submit).toHaveBeenCalledTimes(1);
  await expect(localProviders(null, wan).submit("", { mode: "local", model: "m", prompt: "p", aspectRatio: "1:1" })).rejects.toThrow(/isn't available/);
});
