import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_LOCAL_SETTINGS } from "../../src/lib/models";
import { encodePng } from "../../src/lib/server/png";
import { LocalEngine } from "../../src/lib/server/local/engine";
import { FileHashes } from "../../src/lib/server/local/hashes";
import { LoraLibrary } from "../../src/lib/server/local/loras";
import { ModelRegistry } from "../../src/lib/server/local/registry";
import { fakeCheckpoint, TENSORS } from "../support/fakeCheckpoint";
import { fakeLora } from "../support/fakeLora";

/** The engine that keeps its model loaded, with stand-ins for both programs of stable-diffusion.cpp. */
let root: string;
let engine: LocalEngine;
let model: string;
let other: string;
let sha256: string;
let free: number;
const lines = (name: string) => (existsSync(path.join(root, name)) ? readFileSync(path.join(root, name), "utf8").trim().split("\n") : []);

beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.stubEnv("AZULEJO_KEEP_MODEL", "90"); // it is off otherwise
  root = mkdtempSync(path.join(tmpdir(), "azulejo-resident-"));
  const programs = path.join(root, "engine");
  mkdirSync(programs);
  writeFileSync(path.join(root, "out.png"), encodePng(1024, 1024, new Uint8Array(1024 * 1024 * 3).fill(90)));
  writeFileSync(path.join(programs, "sd-cli"), `#!/bin/bash
if [ "$1" = --list-devices ]; then printf 'Vulkan0\\tNVIDIA Test\\n'; exit; fi
printf '%s|' "$@" >> '${root}/cli'; echo >> '${root}/cli'
case "$*" in *hungry*) case "$*" in *--vae-tiling*) ;; *) echo '[E] ErrorOutOfDeviceMemory'; exit 1;; esac;; esac
cp '${root}/out.png' output.png`, { mode: 0o755 });
  writeFileSync(path.join(programs, "sd-server"), `#!${process.execPath}
const fs = require("fs"), http = require("http"), path = require("path");
const at = (name) => process.argv[process.argv.indexOf(name) + 1];
const note = (text) => fs.appendFileSync("${root}/server", text + "\\n");
note("start " + path.basename(at("-m")));
const jobs = new Map(), read = new Set();
http.createServer((ask, answer) => {
  const chunks = []; ask.on("data", (each) => chunks.push(each)); ask.on("end", () => {
    if (ask.url.endsWith("/capabilities")) return answer.end("{}");
    if (ask.method === "GET") return answer.end(JSON.stringify(jobs.get(ask.url.split("/").at(-1))));
    const body = JSON.parse(Buffer.concat(chunks).toString());
    note(JSON.stringify(body));
    if (body.prompt.startsWith("dies")) process.exit(1);
    if (body.prompt.startsWith("hungry")) { console.log("[E] ErrorOutOfDeviceMemory"); jobs.set("j", { status: "failed" }); return answer.end('{"id":"j"}'); }
    for (const { path: name } of body.lora) if (!read.has(name)) { read.add(name); console.log("[I] diffusion: (7 / 9) LoRA tensors have been applied, lora_file_path = " + path.join(at("--lora-model-dir"), name) + " --- lora.hpp:1"); }
    process.stdout.write("  |=>  | 3/20 - 2.16it/s\\r");
    jobs.set("j", { status: "generating" });
    if (!body.prompt.startsWith("slow")) setTimeout(() => jobs.set("j", { status: "completed", result: { images: [{ b64_json: fs.readFileSync("${root}/out.png").toString("base64") }] } }), 50);
    answer.end('{"id":"j"}');
  });
}).listen(at("-l"));`, { mode: 0o755 });
  const registry = new ModelRegistry(path.join(root, "models"));
  model = registry.add(fakeCheckpoint(path.join(root, "one.safetensors"), TENSORS.sdxl)).id;
  other = registry.add(fakeCheckpoint(path.join(root, "two.safetensors"), TENSORS.sdxl)).id;
  const hashes = new FileHashes(registry.folder), loras = new LoraLibrary(registry.folder, hashes);
  const file = fakeLora(path.join(root, "ana.safetensors"), "ana");
  await loras.update([{ path: file, size: 1, family: "sdxl", kind: "LoRA" }] as never);
  sha256 = createHash("sha256").update(readFileSync(file)).digest("hex");
  engine = new LocalEngine(programs, registry, hashes, loras, undefined, null);
  free = 15e9;
  engine.memory = async () => ({ free, total: 16e9 });
  engine.ram = () => ({ available: 40e9, total: 64e9 });
});
afterEach(() => {
  engine.close();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

const send = async (prompt: string, more: object = {}, use = model) => (await engine.submit("r", { mode: "local", model: use, prompt, aspectRatio: "1:1", settings: { ...DEFAULT_LOCAL_SETTINGS, seed: 5, negativePrompt: "blur", ...more } } as never)).providerJobId;
const end = (id: string) => vi.waitFor(async () => { const result = await engine.check(id); if (result.state !== "completed" && result.state !== "failed") throw new Error(result.state); return result; }, 8000);
const make = async (...all: Parameters<typeof send>) => end(await send(...all));
const starts = () => lines("server").filter((each) => each.startsWith("start"));
const withLora = () => ({ loras: [{ sha256, name: "ana", strength: 0.7, modelId: null, versionId: null, versionName: null }] });

it("loads a model once for several pictures, and knows its LoRAs also when they were read before", async () => {
  for (let n = 0; n < 2; n++) {
    const result = await make("vase", withLora());
    expect(result.state).toBe("completed");
    expect(result.state === "completed" && (await result.identify!()).loras).toMatchObject([{ sha256, tensors: 7 }]);
  }
  expect(starts()).toEqual(["start one.safetensors"]);
  expect(lines("cli")).toEqual([]);
  expect(JSON.parse(lines("server")[1])).toMatchObject({ prompt: "vase", negative_prompt: "blur", width: 1024, height: 1024, seed: 5, lora: [{ path: `${sha256}.safetensors`, multiplier: 0.7 }], sample_params: { sample_steps: 20, sample_method: "euler_a", guidance: { txt_cfg: 7 } } });
  await make("vase", {}, other);
  expect(starts()).toEqual(["start one.safetensors", "start two.safetensors"]);
});

it("gives the memory back when it rests, and when something else needs the card", async () => {
  vi.stubEnv("AZULEJO_KEEP_MODEL", "0.3");
  await make("vase");
  const rested = async () => { free = 15e9; await make("vase"); return starts().length; };
  await new Promise((resolve) => setTimeout(resolve, 700));
  expect(await rested()).toBe(2);
  await engine.letGo();
  expect(await rested()).toBe(3);
});

it("only uses it while there is room, and never when it is turned off", async () => {
  free = 3e9;
  expect((await make("vase")).state).toBe("completed");
  vi.stubEnv("AZULEJO_KEEP_MODEL", "0");
  free = 15e9;
  expect((await make("vase")).state).toBe("completed");
  expect(starts()).toEqual([]);
  expect(lines("cli")).toHaveLength(2);
});

it("makes the picture with sd-cli when the loaded engine dies", async () => {
  expect((await make("dies")).state).toBe("completed");
  expect(lines("cli")).toHaveLength(1);
  expect((await make("vase")).state).toBe("completed"); // and the next one is quick again
  expect(starts()).toHaveLength(2);
});

it("tries again in a way that needs less when the graphics memory runs out", async () => {
  expect((await make("hungry")).state).toBe("completed");
  const all = lines("cli");
  expect(all).toHaveLength(2);
  expect(all[0]).not.toContain("--vae-tiling");
  expect(all[1]).toMatch(/^--max-vram\|4\|--vae-tiling\|/);
});

it("doesn't wait forever for a card that is nearly full", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"], shouldAdvanceTime: true, advanceTimeDelta: 50 });
  engine.memory = async () => ({ free: 5.5e9, total: 16e9 });
  (engine as unknown as { runs: Map<string, { needs: { bytes: number } }> }).runs.set = function (id, run) { run.needs.bytes = 8.4e9; return Map.prototype.set.call(this, id, run) as never; };
  const id = await send("vase");
  await vi.waitFor(async () => expect(await engine.check(id)).toMatchObject({ state: "queued", message: expect.stringMatching(/^Waiting for graphics memory/) }));
  await vi.advanceTimersByTimeAsync(20_000);
  vi.useRealTimers();
  expect((await end(id)).state).toBe("completed");
  expect(lines("cli")[0]).toMatch(/^--max-vram\|4\|/);
});

it("can be canceled while it paints, and goes on with the next one", async () => {
  const slow = await send("slow");
  await vi.waitFor(async () => expect(await engine.check(slow)).toMatchObject({ message: "Step 3 of 20." }), 5000);
  const next = await send("vase");
  engine.cancel(slow);
  expect((await end(next)).state).toBe("completed");
});

it("takes every trace of color out of a black and white photograph", async () => {
  const { default: sharp } = await import("sharp");
  await sharp({ create: { width: 1024, height: 1024, channels: 3, background: "#c08040" } }).png().toFile(path.join(root, "out.png"));
  const result = await make("vase", { mono: true });
  const { channels } = await sharp(result.state === "completed" ? await result.load() : Buffer.alloc(0)).toColourspace("srgb").stats();
  expect(channels[0].mean).toBeCloseTo(channels[2].mean, 5);
  expect(channels[0].mean).toBeGreaterThan(50);
});

it("keeps no model unless that was asked for", async () => {
  vi.stubEnv("AZULEJO_KEEP_MODEL", undefined);
  expect((await make("vase")).state).toBe("completed");
  expect(starts()).toEqual([]);
  expect(lines("cli")).toHaveLength(1);
});

it("replaces a server that has grown, and stops one that grows too much", async () => {
  await make("vase");
  engine.size = () => 9e9;
  await make("vase");
  engine.size = () => 1e9;
  await make("vase");
  expect(starts()).toHaveLength(2);
  engine.size = () => 13e9;
  expect((await make("slow")).state).toBe("completed"); // by sd-cli
  expect(lines("cli")).toHaveLength(1);
});
