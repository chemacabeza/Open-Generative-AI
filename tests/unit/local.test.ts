import Database from "better-sqlite3";
import { chmodSync, existsSync, copyFileSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { copyFormats, relativePath, sortLoras } from "../../src/lib/loraList";
import { DEFAULT_LOCAL_SETTINGS, type AppliedLora, type LocalLora, type LoraSort } from "../../src/lib/models";
import { AUTO_LOOK } from "../../src/lib/women";
import { faceWarning, needsReview, problemTitle } from "../../src/lib/jobs";
import { openDb, type Db } from "../../src/lib/server/db";
import { JobConflict, JobService } from "../../src/lib/server/jobService";
import { inspectFile } from "../../src/lib/server/local/checkpoint";
import { describeAdapter, inspectAdapter } from "../../src/lib/server/local/adapter";
import { INTERRUPTED, LocalEngine, LoraReport, type Found } from "../../src/lib/server/local/engine";
import { readGpu } from "../../src/lib/server/local/gpu";
import { FileHashes } from "../../src/lib/server/local/hashes";
import { LocalAi } from "../../src/lib/server/local/localAi";
import { LoraPreferences } from "../../src/lib/server/local/loraPrefs";
import { LoraLibrary } from "../../src/lib/server/local/loras";
import { FolderWatch } from "../../src/lib/server/local/watch";
import { ModelRegistry } from "../../src/lib/server/local/registry";
import { ModelScan } from "../../src/lib/server/local/scan";
import { encodePng } from "../../src/lib/server/png";
import { ImageStorage } from "../../src/lib/server/storage";
import { parseCreateRequest } from "../../src/lib/server/validation";
import { fakeCheckpoint, TENSORS } from "../support/fakeCheckpoint";
import { fakeEngine } from "../support/fakeEngine";
import { fakeLora, LORA } from "../support/fakeLora";

let root: string;
beforeEach(() => (root = mkdtempSync(path.join(tmpdir(), "azulejo local "))));
afterEach(() => rmSync(root, { recursive: true, force: true }));
const uuid = (n: number) => `11111111-1111-4111-8111-${String(n).padStart(12, "0")}`;

describe("checkpoint files", () => {
  const file = () => path.join(root, "model.safetensors");

  it("recognizes both families", () => {
    expect(inspectFile(fakeCheckpoint(file(), TENSORS.sd1)).family).toBe("sd1");
    expect(inspectFile(fakeCheckpoint(file(), TENSORS.sdxl)).family).toBe("sdxl");
  });

  it.each([
    ["a truncated file", TENSORS.sd1, 10, /incomplete/],
    ["a LoRA", { "lora_unet_x.lora_down.weight": [4, 4] }, 0, /isn't a complete/],
    ["an inpainting model", { ...TENSORS.sd1, "model.diffusion_model.input_blocks.0.0.weight": [320, 9, 3, 3] }, 0, /inpainting/],
    ["a model without a decoder", { ...TENSORS.sd1, "first_stage_model.decoder.conv_in.weight": undefined }, 0, /no image decoder/],
    ["Stable Diffusion 2", { ...TENSORS.sd1, "model.diffusion_model.input_blocks.1.1.transformer_blocks.0.attn2.to_k.weight": [320, 1024] }, 0, /isn't supported/],
  ])("explains why it can't use %s", (_name, tensors, missing, message) => {
    const present = Object.fromEntries(Object.entries(tensors).filter(([, shape]) => shape)) as Record<string, number[]>;
    expect(() => inspectFile(fakeCheckpoint(file(), present, missing))).toThrow(message);
  });

  it("rejects other files, and a header that claims to be huge", () => {
    writeFileSync(file(), "hello, this is text");
    expect(() => inspectFile(file())).toThrow(/valid .safetensors/);
    writeFileSync(file(), Buffer.concat([Buffer.alloc(8, 0xff), Buffer.alloc(50)]));
    expect(() => inspectFile(file())).toThrow(/valid .safetensors/);
    expect(() => inspectFile(path.join(root, "none.safetensors"))).toThrow(/can't be found/);
  });
});

describe("the list of models", () => {
  it("survives a restart, notices changed files, and never deletes one", () => {
    const folder = path.join(root, "models");
    const file = fakeCheckpoint(path.join(root, "my files", "Vase v1.safetensors"));
    const { id } = new ModelRegistry(folder).add(file);
    const registry = new ModelRegistry(folder);
    expect(registry.list()).toMatchObject([{ id, name: "Vase v1", family: "sd1", available: true }]);
    expect(registry.add(file).id).toBe(id);
    fakeCheckpoint(file, TENSORS.sdxl);
    expect(registry.list()[0].available).toBe(false);
    expect(() => registry.resolve(id)).toThrow(/missing or has changed/);
    registry.remove(id);
    expect(registry.list()).toEqual([]);
    expect(existsSync(file)).toBe(true);
  });
});

describe("choosing models", () => {
  const folder = () => path.join(root, "models");
  const scanIn = (registry: ModelRegistry) => new ModelScan(registry, path.join(root, "home"));
  const fooocus = (name: string) => path.join(root, "home/Fooocus/models", name);

  it("remembers the selection after a restart, and forgets it with the model", () => {
    const registry = new ModelRegistry(folder());
    registry.add(fakeCheckpoint(path.join(root, "a.safetensors")));
    const { id } = registry.add(fakeCheckpoint(path.join(root, "b.safetensors")));
    expect(registry.selected).toBeNull();
    registry.select(id);
    expect(new ModelRegistry(folder()).selected).toBe(id);
    for (const wrong of ["other", undefined, 1]) expect(() => registry.select(wrong)).toThrow(/isn't in your list/);
    registry.remove(id);
    expect(new ModelRegistry(folder()).selected).toBeNull();
  });

  it("reads the list that version 0.2 saved", () => {
    const { id } = new ModelRegistry(folder()).add(fakeCheckpoint(path.join(root, "a.safetensors")));
    const file = path.join(folder(), "models.json");
    const { models } = JSON.parse(readFileSync(file, "utf8"));
    writeFileSync(file, JSON.stringify({ device: "Vulkan1", models }));
    const registry = new ModelRegistry(folder());
    expect(registry).toMatchObject({ device: "Vulkan1", selected: null });
    expect(registry.list()).toMatchObject([{ id, available: true }]);
  });

  it("never lists the same file twice, whichever path leads to it", () => {
    const registry = new ModelRegistry(folder());
    const file = fakeCheckpoint(path.join(root, "a.safetensors"));
    symlinkSync(file, path.join(root, "link.safetensors"));
    linkSync(file, path.join(root, "hard.safetensors"));
    const { id } = registry.add(file);
    registry.select(id);
    for (const name of ["a", "link", "hard"]) expect(registry.add(path.join(root, `${name}.safetensors`)).id).toBe(id);
    expect(registry.list()).toHaveLength(1);
    expect(registry.selected).toBe(id);
  });

  it("finds usable models, explains the others, and changes nothing", () => {
    const xl = fakeCheckpoint(fooocus("checkpoints/sdXL_v10VAEFix.safetensors"), TENSORS.sdxl);
    fakeCheckpoint(fooocus("loras/style.safetensors"), { "lora_unet_x.lora_down.weight": [4, 4] });
    fakeCheckpoint(fooocus("half.safetensors"), TENSORS.sd1, 10);
    writeFileSync(fooocus("notes.txt"), "not a model");
    symlinkSync(xl, fooocus("same.safetensors"));
    symlinkSync(path.join(root, "gone"), fooocus("broken.safetensors"));
    symlinkSync(path.join(root, "home"), fooocus("loop"));
    const registry = new ModelRegistry(folder());
    const scan = scanIn(registry);
    expect(scan.view()).toBeNull();
    scan.run();
    expect(scan.view()).toMatchObject([
      { name: "sdXL_v10VAEFix", path: xl, family: "sdxl", problem: null, added: false },
      { name: "half", family: null, problem: expect.stringMatching(/incomplete/) },
      { name: "style", family: null, problem: expect.stringMatching(/adapter is incomplete/) },
    ]);
    expect(registry.list()).toEqual([]);

    const { id } = registry.add(scan.file(scan.view()![0].id));
    expect(registry.add(scan.file(scan.view()![0].id)).id).toBe(id);
    expect(scan.view()![0].added).toBe(true);
    expect(new ModelRegistry(folder()).list()).toMatchObject([{ id, path: xl }]);
    expect(readdirSync(folder())).toEqual(["models.json"]);
  });

  it("only adds what the last scan found, and checks it again", () => {
    const file = fakeCheckpoint(fooocus("a.safetensors"));
    const registry = new ModelRegistry(folder());
    const scan = scanIn(registry);
    expect(() => scan.file(0)).toThrow(/Scan again/);
    scan.run();
    for (const wrong of [file, "0", 1, -1, 0.5, null, undefined]) expect(() => scan.file(wrong), String(wrong)).toThrow(/Scan again/);
    writeFileSync(file, "replaced since the scan");
    expect(() => registry.add(scan.file(0))).toThrow(/valid .safetensors/);
    expect(registry.list()).toEqual([]);
  });

  it("finds nothing on a computer without those folders", () => {
    const scan = scanIn(new ModelRegistry(folder()));
    scan.run();
    expect(scan.view()).toEqual([]);
  });
});

describe("adapters", () => {
  const file = () => path.join(root, "x.safetensors");
  it("tells families and kinds apart by content", () => {
    expect(inspectAdapter(fakeLora(file()))).toMatchObject({ family: "sdxl", kind: "LoRA" });
    expect(inspectAdapter(fakeLora(file(), 0, LORA.sd1))).toMatchObject({ family: "sd1" });
    const loha = Object.fromEntries(["hada_w1_a", "hada_w1_b", "hada_w2_a", "hada_w2_b"].map((part) => [`lora_unet_input_blocks_4_1_transformer_blocks_0_attn2_to_k.${part}`, [8, 2048]]));
    expect(inspectAdapter(fakeCheckpoint(file(), loha))).toMatchObject({ family: "sdxl", kind: "LoHa" });
  });
  it.each([
    ["Stable Diffusion 2", LORA.sd2, /Stable Diffusion 2/],
    ["half of a pair", { "lora_unet_input_blocks_4_1_x.lora_down.weight": [4, 2048] }, /incomplete/],
    ["DoRA", { ...LORA.sdxl, "lora_unet_input_blocks_4_1_x.dora_scale": [1] }, /DoRA/],
    ["another architecture", { "transformer_blocks.0.attn2.to_k.lora_A.weight": [4, 2048], "transformer_blocks.0.attn2.to_k.lora_B.weight": [4, 4] }, /isn't supported/],
    ["a checkpoint", TENSORS.sdxl, /isn't a LoRA/],
  ])("explains why it can't use %s", (_name, tensors, message) => {
    expect(() => inspectAdapter(fakeCheckpoint(file(), tensors as Record<string, number[]>))).toThrow(message);
  });
  it("doesn't trust a label over the content", () => {
    const tensors = Object.fromEntries(Object.entries(LORA.sd1).map(([name, shape]) => [name, { dtype: "F16", shape, data_offsets: [0, 0] as [number, number] }]));
    expect(describeAdapter({ tensors, metadata: { "modelspec.architecture": "stable-diffusion-xl-v1-base/lora" } }).family).toBe("sd1");
  });

  it("knows an SDXL adapter without cross-attention by its ten blocks, and no other", () => {
    const without = (block: number) => {
      const name = `lora_unet_down_blocks_2_attentions_0_transformer_blocks_${block}_attn1_to_k`;
      const weight = (shape: number[]) => ({ dtype: "F16", shape, data_offsets: [0, 0] as [number, number] });
      return { tensors: { [`${name}.lora_down.weight`]: weight([4, 1280]), [`${name}.lora_up.weight`]: weight([1280, 4]) }, metadata: {} };
    };
    expect(describeAdapter(without(9))).toEqual({ family: "sdxl", kind: "LoRA" });
    for (const block of [0, 3]) expect(() => describeAdapter(without(block))).toThrow("isn't clear");
  });

  it("finds, groups and remembers them in place, also offline and after a restart", async () => {
    const loras = path.join(root, "home/Fooocus/models/loras");
    fakeLora(path.join(loras, "one.safetensors"), "same");
    fakeLora(path.join(loras, "copy of one.safetensors"), "same");
    fakeLora(path.join(loras, "two.safetensors"), "other");
    const start = () => new LocalAi(root, path.join(root, "engine"), { home: path.join(root, "home") });
    const local = start();
    local.look();
    await local.loras.settled();
    expect((await local.view()).loras).toMatchObject([{ name: expect.stringMatching(/one/), copies: [expect.stringMatching(/one/)] }, { name: "two" }]);
    expect(local.scan.view()).toEqual([]);
    const again = start();
    expect(again.loras.list()).toHaveLength(2);
    fakeLora(path.join(loras, "two.safetensors"), "changed!");
    expect(again.loras.list()).toHaveLength(1);
    await again.close();
    await local.close();
  });

  it("lets a removed folder's files go, but keeps the files", async () => {
    const extra = path.join(root, "extra");
    const file = fakeLora(path.join(extra, "a.safetensors"));
    const local = new LocalAi(root, path.join(root, "engine"), { home: path.join(root, "home") });
    local.addFolder(extra);
    await local.loras.settled();
    expect(local.loras.list()).toHaveLength(1);
    local.removeFolder(extra);
    await local.loras.settled();
    expect(local.loras.list()).toEqual([]);
    expect(existsSync(file)).toBe(true);
    for (const wrong of ["", "relative", path.join(root, "none"), file, 5]) expect(() => local.addFolder(wrong)).toThrow();
    await local.close();
  });

  it("believes the engine only when it names every file", () => {
    const wanted = [{ file: "/a b.safetensors", name: "one" }, { file: "/two.safetensors", name: "two" }];
    const report = (...lines: string[]) => {
      const each = new LoraReport();
      lines.forEach((line) => each.read(line));
      return each;
    };
    const te = "[I] te: (774 / 2958) LoRA tensors have been applied, lora_file_path = /a b.safetensors --- lora.hpp:1154";
    const unet = "[I] diffusion: (2166 / 2958) LoRA tensors have been applied, lora_file_path = /two.safetensors --- lora.hpp:1154";
    expect(report().problem([])).toBeNull();
    expect(report(te, unet).problem(wanted)).toBeNull();
    expect(report(te, unet).applied.get("/two.safetensors")).toBe(2166);
    expect(report(te).problem(wanted)).toMatch(/didn't apply two/);
    expect(report(te, unet.replace("2166", "0")).problem(wanted)).toMatch(/didn't apply two/);
    expect(report(te, unet, "[W] can not found lora /x/a03 --- common.cpp:2359").problem(wanted)).toMatch(/partly/);
    expect(report(te, unet, "[W] diffusion: (138 / 792) incompatible LoRA tensors have been skipped, lora_file_path = /two.safetensors --- lora.hpp:1158").problem(wanted)).toMatch(/partly/);
  });
});

describe("the graphics card's status", () => {
  const tool = (script: string) => {
    const file = path.join(root, "nvidia-smi");
    writeFileSync(file, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
    return file;
  };
  it("reads NVIDIA's tool", async () => {
    expect(await readGpu(tool("echo 'NVIDIA Test, 87, 5437, 16376'"))).toEqual({ name: "NVIDIA Test", busy: 87, usedMb: 5437, totalMb: 16376 });
  });
  it.each(["exit 9", "echo 'NVIDIA Test, [N/A], 1, 2'", "true"])("is unknown after: %s", async (script) => {
    expect(await readGpu(tool(script))).toBeNull();
  });
  it("is unknown without the tool", async () => expect(await readGpu(path.join(root, "none"))).toBeNull());
});

describe("local settings", () => {
  const model = { id: "m", label: "Vase", mode: "local" as const, ratios: ["1:1"] };
  const parse = (settings: unknown) => parseCreateRequest({ requestId: uuid(1), mode: "local", model: "m", prompt: "x", aspectRatio: "1:1", settings }, () => model);

  it("fills in defaults and keeps the model's name", () => {
    expect(parse(undefined)).toMatchObject({ modelName: "Vase", input: { settings: DEFAULT_LOCAL_SETTINGS } });
  });

  it.each([{ steps: 0 }, { steps: 2.5 }, { steps: null }, { guidance: "7; rm -rf /" }, { seed: -1 }, { negativePrompt: 5 }, { sampler: "x; rm" }, { loras: "all" }, { loras: [{ sha256: "/etc/passwd", name: "x", strength: 1 }] }, { loras: [{ sha256: "a".repeat(64), name: "x", strength: 9 }] }, { loras: Array(9).fill({ sha256: "a".repeat(64), name: "x", strength: 1 }) }])("rejects %j", (settings) => {
    expect(() => parse(settings)).toThrow();
  });
});

it("leaves switched-off LoRAs out of a request", () => {
  const lora = { sha256: "a".repeat(64), name: "x", strength: 0.5, modelId: null, versionId: null, versionName: null };
  const { input } = parseCreateRequest({ requestId: uuid(1), mode: "local", model: "m", prompt: "x", aspectRatio: "1:1", settings: { ...DEFAULT_LOCAL_SETTINGS, loras: [{ ...lora, enabled: false }, { ...lora, enabled: true }] } }, () => ({ id: "m", label: "Vase", mode: "local", ratios: ["1:1"] }));
  expect(input.settings!.loras).toEqual([lora]);
});

describe("the engine", () => {
  let db: Db;
  let registry: ModelRegistry;
  let engine: LocalEngine;
  let jobs: JobService;
  let model: string;
  let hashes: FileHashes;
  let loras: LoraLibrary;
  const start = () => new LocalEngine(path.join(root, "engine"), registry, hashes, loras);
  const log = () => (existsSync(path.join(root, "calls")) ? readFileSync(path.join(root, "calls"), "utf8").trim().split("\n") : []);

  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    // Stands in for sd-cli. The prompt picks what it does.
    mkdirSync(path.join(root, "engine"));
    writeFileSync(path.join(root, "out.png"), encodePng(512, 512, new Uint8Array(512 * 512 * 3)));
    writeFileSync(
      path.join(root, "engine/sd-cli"),
      `#!/bin/bash
if [ "$1" = --list-devices ]; then printf 'Vulkan0\\tIntel(R) Graphics\\nVulkan1\\tllvmpipe (LLVM)\\nVulkan2\\tNVIDIA Test\\nCPU\\tTest CPU\\n'; exit; fi
printf '%s|' "$@" >> '${root}/calls'; echo >> '${root}/calls'
printf '  |==| 22/178 - 112.79MB/s\\r  |=>  | 3/20 - 2.16it/s\\r'
while [ "$1" != -p ]; do [ "$1" = --lora-model-dir ] && dir=$2; shift; done
for file in "$dir"/*.safetensors; do
  case "$2" in skips*) echo "[W] can not found lora $file --- common.cpp:1" ;; partly*) echo "[W] diffusion: (1 / 9) incompatible LoRA tensors have been skipped, lora_file_path = x --- l:1" ;; esac
  case "$2" in skips*) ;; *) [ -n "$dir" ] && echo "[I] diffusion: (7 / 9) LoRA tensors have been applied, lora_file_path = $(readlink -f "$file") --- lora.hpp:1" ;; esac
done
case "$2" in
  slow*) exec sleep 30 ;;
  memory*) echo '[E] ggml: failed to allocate CPU buffer of size 1'; exit 1 ;;
  family*) echo "[E] generate failed: cannot read model family from 'x'"; exit 1 ;;
  empty*) exit 0 ;;
  garbage*) echo nope > output.png ;;
  *) sleep 0.1; cp '${root}/out.png' output.png ;;
esac`,
    );
    chmodSync(path.join(root, "engine/sd-cli"), 0o755);
    registry = new ModelRegistry(path.join(root, "models"));
    model = registry.add(fakeCheckpoint(path.join(root, "vase.safetensors"))).id;
    hashes = new FileHashes(registry.folder);
    loras = new LoraLibrary(registry.folder, hashes);
    engine = start();
    db = openDb(root);
    jobs = service();
  });
  afterEach(() => {
    engine.close();
    db.close();
    vi.restoreAllMocks();
  });
  const service = () => new JobService({ db, storage: new ImageStorage(root), providers: { local: engine } });
  const create = async (n: number, prompt: string, settings = { ...DEFAULT_LOCAL_SETTINGS }) => {
    await jobs.create(uuid(n), { mode: "local", model, prompt, aspectRatio: "1:1", settings }, "vase").submission;
  };
  const until = (n: number, status: string) =>
    vi.waitFor(async () => {
      db.prepare("UPDATE jobs SET next_check_at = 0 WHERE next_check_at IS NOT NULL").run();
      await jobs.tick();
      expect(jobs.get(uuid(n))!.status).toBe(status);
    }, 5000);

  it("never offers the graphics that draw the desktop next to a real card, not even when they were chosen", async () => {
    expect((await engine.listDevices()).map(({ id }) => id)).toEqual(["Vulkan2", "CPU"]);
    registry.device = "Vulkan0";
    await create(1, "vase");
    await until(1, "completed");
    expect(log()[0]).toContain("--backend|Vulkan2|");
  });

  it("waits while the computer's own memory is nearly full, and starts by itself afterwards", async () => {
    let available = 5e9;
    engine.ram = () => ({ available, total: 64e9 });
    vi.useFakeTimers({ toFake: ["setTimeout"], shouldAdvanceTime: true, advanceTimeDelta: 50 });
    await create(1, "vase");
    await vi.waitFor(async () => { db.prepare("UPDATE jobs SET next_check_at = 0 WHERE next_check_at IS NOT NULL").run(); await jobs.tick(); expect(jobs.get(uuid(1))).toMatchObject({ status: "queued", message: expect.stringMatching(/^Waiting for memory: 5\.0 GB/) }); });
    expect(log()).toEqual([]);
    available = 20e9;
    await vi.advanceTimersByTimeAsync(5500);
    vi.useRealTimers();
    await until(1, "completed");
  });

  it("stops the engine before the computer runs out of memory, and says so", async () => {
    let available = 20e9;
    engine.ram = () => ({ available, total: 64e9 });
    await create(1, "slow");
    await until(1, "processing");
    available = 2e9;
    await until(1, "failed");
    expect(jobs.get(uuid(1))!.message).toMatch(/enough memory/);
    available = 20e9;
    await create(2, "vase");
    await until(2, "completed");
  });

  it("passes a prompt as one plain argument, on the graphics card, and records the settings", async () => {
    const prompt = `--help "; touch ${root}/hacked; $(touch ${root}/hacked) %d`;
    await create(1, prompt, { ...DEFAULT_LOCAL_SETTINGS, negativePrompt: "-blur" });
    await until(1, "completed");
    const job = jobs.get(uuid(1))!;
    expect(job).toMatchObject({ width: 512, modelName: "vase", device: "NVIDIA Test", settings: { steps: 20, negativePrompt: "-blur" } });
    expect(log()[0]).toContain(`--backend|Vulkan2|-m|${path.join(root, "vase.safetensors")}|-p|${prompt}|-n|-blur|-W|512|-H|512|--steps|20|--cfg-scale|7|--sampling-method|euler_a|--seed|${job.settings!.seed}|`);
    expect(existsSync(path.join(root, "hacked"))).toBe(false);
  });

  describe("several people in one picture", () => {
    const people = ["ana", "eva"].map((name) => ({ name, sha256: "" }));
    let input: Parameters<JobService["create"]>[1];
    const calls = () => (existsSync(path.join(root, "several/calls")) ? readFileSync(path.join(root, "several/calls"), "utf8").trim().split("\n") : []);
    beforeEach(async () => {
      engine.close();
      engine = new LocalEngine(fakeEngine(path.join(root, "several")), registry, hashes, loras);
      jobs = service();
      model = registry.add(fakeCheckpoint(path.join(root, "xl.safetensors"), TENSORS.sdxl)).id;
      const files = ["ana", "eva", "film"].map((name) => ({ path: fakeLora(path.join(root, `${name}.safetensors`), name), size: 1, family: "sdxl", kind: "LoRA" }) as const);
      await loras.update(files);
      const applied: AppliedLora[] = files.map(({ path: file }) => ({ sha256: createHash("sha256").update(readFileSync(file)).digest("hex"), name: path.basename(file, ".safetensors"), strength: 0.7, modelId: null, versionId: null, versionName: null }));
      people.forEach((each, at) => (each.sha256 = applied[at].sha256));
      input = { mode: "local", model, prompt: "scene of two", aspectRatio: "3:2", settings: { ...DEFAULT_LOCAL_SETTINGS, seed: 5, loras: applied, people: people.map(({ name, sha256 }) => ({ lora: sha256, name, prompt: `${name} whole`, face: `${name} close`, extras: [] })) } };
    });
    const make = async () => void (await jobs.create(uuid(1), input, "xl").submission);
    /** What the face finder says about the scenes, one after the other, and about each woman who was painted again. Nothing, where that isn't the point. */
    const sees = (scene: (wanted?: number) => Found[], body: (at: number) => Found[] | null = () => null) => {
      let bodies = 0;
      engine.faces = async (file, wanted) => (path.basename(file) === "body.png" ? body(bodies++) : scene(wanted));
    };
    const box = (left: number) => ({ left, top: 150, width: 120, height: 150 });

    it("paints the scene without anybody's LoRA, and then each one with only her own", async () => {
      sees(() => [box(850), box(250)]);
      await make();
      await until(1, "completed");
      expect(jobs.get(uuid(1))).toMatchObject({ width: 1216, height: 832 });
      const all = calls();
      expect(all.map((call) => /\|-p\|(\w+ \w+)/.exec(call)![1])).toEqual(["scene of", "ana whole", "eva whole", "scene of", "ana close", "eva close"]);
      expect(all.map((call) => call.match(/<lora:/g)!.length)).toEqual([1, 2, 2, 1, 2, 2]); // the style is for everybody
      expect(all.map((call) => /\|-W\|(\d+)\|-H\|(\d+)/.exec(call)!.slice(1).join("x"))).toEqual(["1216x832", "832x1216", "832x1216", "1216x832", "1024x1024", "1024x1024"]);
      expect(all.map((call) => call.includes("|-i|"))).toEqual([false, true, true, true, true, true]);
      expect(all.map((call) => call.includes("|--mask|"))).toEqual([false, true, true, false, true, true]);
      expect(readdirSync(path.join(root, "several")).some((name) => name.startsWith("part"))).toBe(false);
    });

    it("gives one alone her LoRA from the start, and only her face a second pass", async () => {
      input = { ...input, settings: { ...input.settings!, people: input.settings!.people!.slice(0, 1), loras: input.settings!.loras!.slice(0, 1) } };
      sees(() => [box(500)]);
      await make();
      await until(1, "completed");
      expect(calls().map((call) => /\|-p\|(\w+ \w+)/.exec(call)![1])).toEqual(["scene of", "ana close"]);
      expect(calls().every((call) => call.includes("<lora:"))).toBe(true);
      sees(() => []); // she looks away
      await jobs.create(uuid(2), input, "xl").submission;
      await until(2, "completed");
      expect(calls()).toHaveLength(3);
    });

    const arg = (call: string, name: string) => new RegExp(`\\|${name}\\|([^|]*)\\|`).exec(call)?.[1];
    it("makes a wrong scene again from a drawn layout with the right number of people, never in the same way", async () => {
      const asked: unknown[] = [];
      const answers = [[box(50), box(350), box(850)], [box(250), box(850)]];
      sees((wanted) => (asked.push(wanted), answers.shift() ?? []));
      await make();
      await until(1, "completed");
      expect(calls()).toHaveLength(7);
      const [first, second] = calls();
      expect(first).not.toContain("|-i|");
      expect(second).toMatch(/\|-i\|[^|]*layout\.png\|--strength\|0\.8\|/);
      expect(arg(second, "--seed")).not.toBe(arg(first, "--seed"));
      expect(arg(second, "-n")).toContain("extra people");
      expect(arg(second, "-p")).toBe(arg(first, "-p"));
      expect(asked).toEqual([2, 2]);
      expect(jobs.get(uuid(1))!.outcome).toBeNull();
    }, 15_000);

    it("keeps the closest picture when no scene is right, says what is wrong, and lets the user decide", async () => {
      const answers = [[], [box(50), box(450), box(850)], [box(50), box(300), box(600), box(900)]];
      sees(() => answers.shift() ?? []);
      await make();
      await until(1, "completed");
      const all = calls();
      expect(new Set(all.slice(0, 3).map((call) => `${arg(call, "--seed")} ${arg(call, "--strength")}`)).size).toBe(3);
      expect(all).toHaveLength(8); // three scenes, and then both women over the largest two of three
      const job = jobs.get(uuid(1))!;
      expect(job).toMatchObject({ width: 1216, height: 832, outcome: { faces: { wanted: 2, found: 3, missing: [], accepted: false } } });
      expect(needsReview(job)).toBe(true);
      expect(faceWarning(job)).toBe("This picture shows 3 faces instead of 2. Somebody is in it whom you didn’t ask for.");
      expect(jobs.image(uuid(1))).not.toBeNull();

      const kept = jobs.accept(uuid(1))!;
      expect(kept).toMatchObject({ status: "completed", outcome: { faces: { found: 3, accepted: true } } });
      expect(needsReview(kept)).toBe(false);
      expect(jobs.accept(uuid(1))).toEqual(kept); // a second click changes nothing
      expect(jobs.accept(uuid(9))).toBeNull();
      expect(faceWarning(service().get(uuid(1))!)).not.toBeNull(); // also after a restart
    }, 15_000);

    it("paints a woman once more, and closer to the scene, when she lost her place", async () => {
      // Her part is 832 × 1216 and shows 832 of the scene's rows, so her face has to be about 219 high there.
      const right = [{ left: 328, top: 219, width: 175, height: 219 }], huge = [{ left: 200, top: 100, width: 400, height: 500 }];
      const change = (call: string) => Number(arg(call, "--strength"));
      sees(() => [box(250), box(850)], (at) => [huge, right, right][at]);
      await make();
      await until(1, "completed");
      expect(calls().map((call) => /\|-p\|(\w+ \w+)/.exec(call)![1])).toEqual(["scene of", "ana whole", "ana whole", "eva whole", "scene of", "ana close", "eva close"]);
      expect(change(calls()[2])).toBeLessThan(change(calls()[1]));
      expect(arg(calls()[2], "--seed")).not.toBe(arg(calls()[1], "--seed"));
      // Not forever: what is less wrong stays.
      const before = calls().length;
      sees(() => [box(250), box(850)], () => huge);
      await jobs.create(uuid(2), input, "xl").submission;
      await until(2, "completed");
      expect(calls().length - before).toBe(8);
    }, 15_000);

    it("starts nothing when it is canceled between two scenes", async () => {
      sees(() => (setTimeout(() => jobs.cancel(uuid(1)), 0), []));
      await make();
      await vi.waitFor(() => expect(jobs.get(uuid(1))!.status).toBe("cancelled"), 4000);
      await new Promise((resolve) => setTimeout(resolve, 700));
      expect(calls()).toHaveLength(1);
      expect(engine.working).toBe(false);
    });

    it("keeps the scene that is there when a later pass fails, and says so", async () => {
      const fail = () => writeFileSync(path.join(root, "several/fail"), "[E] ggml_vulkan: Device memory allocation failed: ErrorOutOfDeviceMemory\n");
      input = { ...input, settings: { ...input.settings!, tries: 1 } };
      sees(() => (fail(), [box(50), box(450), box(850)]));
      await make();
      await until(1, "completed");
      expect(faceWarning(jobs.get(uuid(1))!)).toMatch(/^This picture shows 3 faces instead of 2\. The characters themselves couldn’t be painted into it\. .*memory/);
      expect(needsReview(jobs.get(uuid(1))!)).toBe(true); // one scene was wanted, but not one without them
      rmSync(path.join(root, "several/fail"));
      sees(() => (fail(), [box(250), box(850)])); // a right scene without them isn't what was asked for
      await jobs.create(uuid(2), input, "xl").submission;
      await until(2, "failed");
      expect(jobs.get(uuid(2))!.outcome).toEqual({ problem: "memory" });
    }, 15_000);

    it("says who has no place when there are too few, and paints only who has one", async () => {
      sees(() => [box(400)]);
      await make();
      await until(1, "completed");
      expect(calls().slice(3).map((call) => /\|-p\|(\w+ \w+)/.exec(call)![1])).toEqual(["ana whole", "scene of", "ana close"]);
      expect(faceWarning(jobs.get(uuid(1))!)).toBe("This picture shows 1 face instead of 2. eva isn’t in it.");
    }, 15_000);

    it("makes as many scenes as the user allows", async () => {
      sees(() => []);
      for (const [n, tries] of [[1, 1], [2, 5]] as const) {
        const before = calls().length;
        await jobs.create(uuid(n), { ...input, settings: { ...input.settings!, tries } }, "xl").submission;
        await until(n, "completed");
        expect(calls().length - before).toBe(tries);
      }
      expect(needsReview(jobs.get(uuid(1))!)).toBe(false); // one scene, whatever it shows, was the user's own choice
      expect(needsReview(jobs.get(uuid(2))!)).toBe(true);
      expect(() => jobs.accept(uuid(1))).not.toThrow();
    }, 15_000);

    it("refuses to keep what there is nothing to decide about", async () => {
      sees(() => [box(250), box(850)]);
      await make();
      await until(1, "completed");
      expect(() => jobs.accept(uuid(1))).toThrow(/nothing to decide/);
    });

    describe("the face of an invented character", () => {
      const who = "created-11111111-1111-4111-8111-111111111111";
      const marks = [[530, 210], [590, 210], [560, 240], [540, 270], [580, 270]] as const;
      const face = { prompt: "her face", negative: "somebody else", who: "her", seed: 77, keep: true };
      beforeEach(() => {
        input = { mode: "local", model, prompt: "the photograph", aspectRatio: "2:3", woman: { id: who, look: AUTO_LOOK }, settings: { ...DEFAULT_LOCAL_SETTINGS, seed: 5, negativePrompt: "blur", face } };
        engine.faces = async () => [{ ...box(500), marks }];
      });

      it("is painted once more, with words and a seed of its own", async () => {
        await make();
        await until(1, "completed");
        expect(jobs.get(uuid(1))).toMatchObject({ width: 832, height: 1216 });
        const [scene, close, ...more] = calls();
        expect(more).toEqual([]);
        expect(scene).toContain("|-p|the photograph|-n|blur|-W|832|-H|1216|");
        expect(close).toContain("|-p|her face|-n|somebody else|");
        for (const part of ["|-W|1024|-H|1024|", "--seed|77|", "|-i|", "|--mask|"]) expect(close).toContain(part);
      });

      it("begins with her profile picture when that is kept, and only then", async () => {
        const asked: string[][] = [];
        const looked: string[] = [];
        const { default: sharp } = await import("sharp");
        const own = await sharp({ create: { width: 832, height: 1216, channels: 3, background: "#c88" } }).webp().toBuffer();
        engine.portrait = async (...words) => (asked.push(words), own);
        engine.faces = async (file) => (looked.push(path.basename(file)), [{ ...box(500), marks }]);
        await make();
        await until(1, "completed");
        expect([asked, looked]).toEqual([[[who, "her"]], ["scene.png", "profile.png"]]);
        await jobs.create(uuid(2), { ...input, settings: { ...input.settings!, face: { ...face, seed: null, keep: false } } }, "xl").submission;
        await until(2, "completed");
        expect(asked).toHaveLength(1);
        expect(calls().at(-1)).toContain("--seed|6|");
      });

      it("is left as it is when it can't be found", async () => {
        for (const [n, faces] of [[1, null], [2, []]] as const) {
          engine.faces = async () => faces && [...faces];
          await jobs.create(uuid(n), input, "xl").submission;
          await until(n, "completed");
          expect(calls()).toHaveLength(n);
        }
        engine.faces = async () => Promise.reject(new Error("no detector"));
        await jobs.create(uuid(3), input, "xl").submission;
        await until(3, "completed");
      });
    });

    it("works without a face detector, and stops between passes", async () => {
      await make();
      await until(1, "completed");
      expect(calls()).toHaveLength(6);
      await jobs.create(uuid(2), input, "xl").submission;
      await vi.waitFor(() => expect(calls().length).toBeGreaterThan(6), 3000);
      await jobs.cancel(uuid(2));
      const now = calls().length;
      await new Promise((resolve) => setTimeout(resolve, 600));
      expect(calls().length).toBe(now);
      expect(now).toBeLessThan(12);
    });
  });

  it("goes on saying that it reads files while a second folder waits for the first", async () => {
    const scanned = (name: string) => ({ path: fakeLora(path.join(root, `${name}.safetensors`), name), size: 1, family: "sdxl", kind: "LoRA" }) as const;
    const [one, two] = [scanned("one"), scanned("two")];
    const first = loras.update([one]);
    const both = loras.update([one, two]);
    await first;
    expect(loras.checking).toBeGreaterThan(0);
    await both;
    expect(loras.checking).toBe(0);
    expect(loras.list().map(({ name }) => name)).toEqual(["one", "two"]);
  });

  it("makes one image at a time, and keeps the queue moving after a cancel", async () => {
    await create(1, "slow");
    await create(2, "quick");
    await vi.waitFor(async () => {
      await until(1, "processing");
      expect(jobs.get(uuid(1))!.message).toBe("Step 3 of 20.");
    });
    expect(jobs.get(uuid(2))!.status).toBe("queued");
    expect(log()).toHaveLength(1);
    expect(jobs.cancel(uuid(1))!.status).toBe("cancelled");
    await until(2, "completed");
    expect(jobs.get(uuid(1))).toMatchObject({ status: "cancelled", message: "You canceled this image." });
    expect(log()).toHaveLength(2);
  });

  it("can cancel an image that is still waiting", async () => {
    await create(1, "slow");
    await create(2, "quick");
    jobs.cancel(uuid(2));
    jobs.cancel(uuid(1));
    await create(3, "quick");
    await until(3, "completed");
    expect(log()).toHaveLength(2);
  });

  it.each([
    ["memory", /enough memory/, "memory"],
    ["family", /can't use this model file/, "model"],
    ["empty", /stopped with an error/, "engine"],
    ["garbage", /stopped with an error/, "engine"],
  ])("explains a failure: %s", async (prompt, message, problem) => {
    await create(1, prompt);
    await until(1, "failed");
    expect(jobs.get(uuid(1))!.outcome).toEqual({ problem });
    expect(problemTitle(jobs.get(uuid(1))!)).not.toBeNull();
    expect(jobs.get(uuid(1))!.message).toMatch(message);
    expect(readdirSync(path.join(root, "images"))).toEqual([]);
  });

  it("says when a model file is gone, without starting", async () => {
    rmSync(path.join(root, "vase.safetensors"));
    await create(1, "x");
    expect(jobs.get(uuid(1))).toMatchObject({ status: "failed", message: expect.stringMatching(/missing or has changed/) });
    expect(log()).toEqual([]);
  });

  it("marks an image interrupted by a restart, and doesn't start it again", async () => {
    await create(1, "slow");
    expect(readdirSync(path.join(root, "models/.work"))).toHaveLength(1);
    engine.close();
    expect(existsSync(path.join(root, "models/.work"))).toBe(false);
    engine = start();
    jobs = service();
    await until(1, "failed");
    expect(jobs.get(uuid(1))!.message).toBe(INTERRUPTED);
    expect(log().length).toBeLessThanOrEqual(1);
  });

  it("uses the device chosen in Settings", async () => {
    registry.device = "CPU";
    await create(1, "x");
    await until(1, "completed");
    expect(jobs.get(uuid(1))!.device).toBe("Test CPU");
  });

  describe("with LoRAs", () => {
    const apply = async (n: number, prompt: string, seeds = ["sun", "sea"]) => {
      const applied = [];
      for (const [index, seed] of seeds.entries()) {
        const sha256 = await loras.add(fakeLora(path.join(root, `odd <name>:${seed}.safetensors`), seed, LORA.sd1));
        applied.push({ sha256, name: seed, strength: index === 0 ? 0.8 : 1.25, modelId: null, versionId: null, versionName: null });
      }
      await create(n, prompt, { ...DEFAULT_LOCAL_SETTINGS, loras: applied });
      return applied;
    };

    it("passes them in order through names of its own, and records exactly which files", async () => {
      const [sun, sea] = await apply(1, "a vase");
      await until(1, "completed");
      const job = jobs.get(uuid(1))!;
      expect(log()[0]).toMatch(/\|--lora-model-dir\|[^|]*models\/\.work\/local_[^|]*\/loras\|-p\|a vase<lora:a01:0\.8><lora:a02:1\.25>\|/);
      expect(job.prompt).toBe("a vase");
      expect(job.settings!.loras).toEqual([sun, sea]);
      expect(job.provenance).toMatchObject({ sha256: await hashes.of(path.join(root, "vase.safetensors")), loras: [{ sha256: sun.sha256, tensors: 7 }, { sha256: sea.sha256, tensors: 7 }] });
      expect(readdirSync(path.join(root, "models/.work"))).toEqual([]);
    });

    it.each([["skips one", /didn't apply sun, sea/], ["partly", /only partly applied/]])("discards an image when the engine %s", async (prompt, message) => {
      await apply(1, prompt);
      await until(1, "failed");
      expect(jobs.get(uuid(1))!.message).toMatch(message);
      expect(readdirSync(path.join(root, "images"))).toEqual([]);
    });

    it("doesn't start when a file is missing or the prompt names one", async () => {
      const [lora] = await apply(1, "first", ["sun"]);
      await until(1, "completed");
      rmSync(path.join(root, "odd <name>:sun.safetensors"));
      await create(2, "x", { ...DEFAULT_LOCAL_SETTINGS, loras: [lora] });
      expect(jobs.get(uuid(2))).toMatchObject({ status: "failed", message: expect.stringMatching(/Missing on this computer: sun/) });
      await create(3, "x <lora:/etc/passwd:1>");
      expect(jobs.get(uuid(3))).toMatchObject({ status: "failed", message: expect.stringMatching(/<lora:…> tag/) });
      expect(log()).toHaveLength(1);
    });
  });

  it("waits for a training, and for enough graphics memory, and says so", async () => {
    let held = true;
    let free = 1e9;
    engine.hold = () => held;
    engine.memory = async (device) => (device === "NVIDIA Test" ? { free, total: 16e9 } : null);
    vi.useFakeTimers({ toFake: ["setTimeout"], shouldAdvanceTime: true });
    try {
      await create(1, "a vase");
      const said = async (text: string) => vi.waitFor(async () => {
        db.prepare("UPDATE jobs SET next_check_at = 0 WHERE next_check_at IS NOT NULL").run();
        await jobs.tick();
        expect(jobs.get(uuid(1))).toMatchObject({ status: "queued", message: expect.stringContaining(text) });
      }, 5000);
      await said("a LoRA is being trained or a video is being made");
      held = false;
      engine.wake();
      await said("Waiting for graphics memory: 1.0 GB are free");
      expect(log()).toEqual([]);
      free = 9e9;
      await vi.advanceTimersByTimeAsync(5000);
      await until(1, "completed");
      expect(jobs.get(uuid(1))!.message).toBeNull();
      // Nothing can free more than the card has.
      engine.memory = async () => ({ free: 1.4e9, total: 1.5e9 });
      await create(2, "another vase");
      await until(2, "completed");
    } finally {
      vi.useRealTimers();
    }
  });

  it("waits while Fooocus uses the graphics card, and leaves it after each picture", async () => {
    let fooocus = true;
    const happened: string[] = [];
    engine.memory = async () => (happened.push("looked"), { free: 9e9, total: 16e9 });
    engine.card = { take: async (_who, waiting) => (fooocus ? (waiting?.("Waiting for Fooocus"), false) : (happened.push("took"), true)), leave: () => void happened.push("left") };
    vi.useFakeTimers({ toFake: ["setTimeout"], shouldAdvanceTime: true });
    try {
      await create(1, "a vase");
      await vi.waitFor(async () => {
        db.prepare("UPDATE jobs SET next_check_at = 0 WHERE next_check_at IS NOT NULL").run();
        await jobs.tick();
        expect(jobs.get(uuid(1))).toMatchObject({ status: "queued", message: "Waiting for Fooocus" });
      }, 5000);
      expect(happened).toEqual([]);
      expect(log()).toEqual([]);
      fooocus = false;
      await vi.advanceTimersByTimeAsync(1000);
      await until(1, "completed");
      expect(happened).toEqual(["took", "looked", "left"]);
      engine.memory = async () => ({ free: 1e9, total: 16e9 }); // it isn't kept while another program is in the way
      await create(2, "another vase");
      await vi.waitFor(() => expect(happened).toEqual(["took", "looked", "left", "took", "left"]));
      jobs.cancel(uuid(2));
      await vi.advanceTimersByTimeAsync(6000);
      expect(happened.at(-1)).toBe("left");
      expect(happened.filter((each, at) => each === "took" && happened[at + 1] === "took")).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("only cancels local images", () => {
    const cloud = new JobService({ db, storage: new ImageStorage(root), providers: { live: { submit: () => new Promise(() => undefined), check: async () => ({ state: "queued" }) } } });
    cloud.create(uuid(9), { mode: "live", model: "nano-banana", prompt: "x", aspectRatio: "1:1" });
    expect(() => cloud.cancel(uuid(9))).toThrow(JobConflict);
  });
});

it("brings an older library up to date without losing anything", () => {
  const db = openDb(root);
  db.exec("ALTER TABLE jobs DROP COLUMN outcome; DROP TABLE women_covers; ALTER TABLE jobs DROP COLUMN regenerated; ALTER TABLE jobs DROP COLUMN saved_at; DROP TABLE women_photos; DROP TABLE combinations; DROP TABLE picture_quality; ALTER TABLE photo_datasets DROP COLUMN album; DROP TABLE lora_people; DROP TABLE prompt_presets; DROP TABLE image_prompts; DROP TABLE prompt_notes; DROP TABLE prompt_templates; DROP TABLE prompt_settings; ALTER TABLE jobs DROP COLUMN reference; DROP INDEX jobs_woman; DROP TABLE women; ALTER TABLE jobs DROP COLUMN woman; ALTER TABLE jobs DROP COLUMN look; ALTER TABLE jobs DROP COLUMN settings; ALTER TABLE jobs DROP COLUMN model_name; ALTER TABLE jobs DROP COLUMN device; ALTER TABLE jobs DROP COLUMN provenance; ALTER TABLE jobs DROP COLUMN cloud; ALTER TABLE jobs DROP COLUMN media; ALTER TABLE jobs DROP COLUMN extra_files; DROP TABLE presets; PRAGMA user_version = 1;");
  db.prepare("INSERT INTO jobs (id, input_hash, mode, model, prompt, aspect_ratio, status, tracking_since, created_at) VALUES (?, 'h', 'demo', 'demo-print', 'old', '1:1', 'failed', 1, 1)").run(uuid(1));
  db.close();
  const upgraded = openDb(root);
  expect(new JobService({ db: upgraded, storage: new ImageStorage(root), providers: {} }).get(uuid(1))).toMatchObject({ prompt: "old", modelName: null });
  upgraded.pragma("user_version = 99");
  upgraded.close();
  expect(() => openDb(root)).toThrow(/newer version/);
  new Database(path.join(root, "azulejo.db")).close();
});

describe("the LoRA library", () => {
  const start = (loraFolder: string | null = path.join(root, "Drive")) => new LocalAi(path.join(root, "data"), path.join(root, "engine"), { home: path.join(root, "home"), loraFolder });
  const names = (local: LocalAi) => local.loras.list().map(({ name }) => name);
  const applied = (sha256: string, strength = 0.8) => ({ sha256, name: "x", strength, modelId: null, versionId: null, versionName: null });

  it("looks in the default folder until another one is added, also deep inside it", async () => {
    fakeLora(path.join(root, "Drive/a/b/c/deep.safetensors"), "deep");
    fakeLora(path.join(root, "Other/mine.safetensors"), "mine");
    const local = start();
    local.look();
    await local.loras.settled();
    expect(names(local)).toEqual(["deep"]);
    local.addFolder(path.join(root, "Other"));
    await local.loras.settled();
    expect(names(local)).toEqual(["mine"]);
    expect(local.scan.folders().some(({ path: folder }) => folder === path.join(root, "Drive"))).toBe(false);
    await local.close();
  });

  it("says which folder is missing, but creates nothing", async () => {
    const local = start();
    local.look();
    expect(local.scan.folders().filter(({ missing }) => missing)).toEqual([{ path: path.join(root, "Drive"), custom: false, missing: true }]);
    expect(existsSync(path.join(root, "Drive"))).toBe(false);
    await local.close();
  });

  it("reads trigger words and pictures next to a file, and follows no links", async () => {
    const at = (name: string) => path.join(root, "Drive", name);
    for (const name of ["a", "b", "c", "d"]) fakeLora(at(`${name}.safetensors`), name);
    writeFileSync(at("a.civitai.info"), "not json");
    writeFileSync(at("a.json"), JSON.stringify({ "activation text": " one,  two   words, one, <lora:x:1>" }));
    writeFileSync(at("a.jpg"), "not a picture");
    writeFileSync(path.join(root, "secret.png"), encodePng(1, 1, Buffer.alloc(3)));
    symlinkSync(path.join(root, "secret.png"), at("b.png"));
    writeFileSync(at("c.preview.png"), readFileSync(path.join(root, "secret.png")));
    const local = start();
    local.look();
    await local.loras.settled();
    const found = Object.fromEntries(local.loras.list().map((lora) => [lora.name, lora]));
    expect(found.a).toMatchObject({ words: ["one", "two words"], preview: true });
    expect(found.b.preview).toBe(false);
    expect(local.loras.preview(found.a.sha256)).toBeNull();
    expect(local.loras.preview(found.c.sha256)?.mime).toBe("image/png");
    expect(local.loras.preview("../../secret")).toBeNull();
    await local.close();
  });

  it("checks files again before they are used", async () => {
    const file = fakeLora(path.join(root, "Drive/a.safetensors"), "a");
    fakeLora(path.join(root, "Drive/small.safetensors"), "s", LORA.sd1);
    const local = start();
    const { id } = local.registry.add(fakeCheckpoint(path.join(root, "base.safetensors"), TENSORS.sdxl));
    local.look();
    await local.loras.settled();
    const [a, small] = local.loras.list();
    expect(local.checkLoras(id, [applied(a.sha256, 1.2)])).toMatchObject([{ sha256: a.sha256, strength: 1.2 }]);
    expect(() => local.checkLoras(id, [applied(small.sha256)])).toThrow(/Stable Diffusion 1/);
    expect(() => local.checkLoras(id, [applied(a.sha256), applied(a.sha256)])).toThrow(/twice/);
    expect(() => local.checkLoras(id, [applied("/etc/passwd")])).toThrow(/Missing/);
    expect(() => local.checkLoras("none", [])).toThrow(/removed/);
    fakeLora(file, "changed");
    expect(() => local.checkLoras(id, [applied(a.sha256)])).toThrow(/Missing on this computer/);
    await local.close();
  });

  it("keeps favorites and mixes, and a damaged list aside", async () => {
    const sha = "a".repeat(64);
    const file = path.join(root, "data/models/lora-prefs.json");
    let { loraPrefs } = start();
    loraPrefs.favorite(sha, true);
    loraPrefs.favorite(sha, true);
    loraPrefs.show("list");
    loraPrefs.resize("large");
    expect(() => loraPrefs.resize("huge")).toThrow(/size/);
    loraPrefs.save("  Two   words ", [applied(sha, 1.1)]);
    loraPrefs.save("Two words", [applied(sha, 0.3)]);
    for (const wrong of ["", " ", 5, "x".repeat(81)]) expect(() => loraPrefs.save(wrong, [applied(sha)])).toThrow(/name/);
    expect(() => loraPrefs.save("empty", [])).toThrow(/Add a LoRA/);
    expect(() => loraPrefs.favorite("../x", true)).toThrow();
    ({ loraPrefs } = start());
    expect(loraPrefs.view()).toMatchObject({ view: "list", tiles: "large", favorites: [sha], mixes: [{ name: "Two words", loras: [{ strength: 0.3 }] }] });
    expect(statSync(file).mode & 0o777).toBe(0o600);
    loraPrefs.remove(loraPrefs.view().mixes[0].id);
    loraPrefs.favorite(sha, false);
    expect(loraPrefs.view()).toMatchObject({ favorites: [], mixes: [] });
    writeFileSync(file, "{");
    ({ loraPrefs } = start());
    expect(loraPrefs.view().mixes).toEqual([]);
    expect(readFileSync(`${file}.damaged`, "utf8")).toBe("{");
  });
});

describe("the order of LoRAs, and copying a mix", () => {
  const sha = (n: number) => String(n).repeat(64).slice(0, 64);
  const lora = (n: number, path: string, more: Partial<LocalLora> = {}): LocalLora => ({ sha256: sha(n), name: path.split("/").at(-1)!.replace(".safetensors", ""), path, family: "sdxl", kind: "LoRA", size: 1, copies: [], words: [], preview: false, modified: 1, ...more });
  const use = (n: number, name: string, strength = 0.8, more: Partial<AppliedLora> = {}): AppliedLora => ({ sha256: sha(n), name, strength, modelId: null, versionId: null, versionName: null, ...more });
  const folders = [{ path: "/a" }, { path: "/z/loras" }, { path: "/z" }];

  it("breaks ties by the path below the scanned folder", () => {
    const all = [lora(1, "/a/z/twin.safetensors", { size: 5 }), lora(2, "/z/loras/b/twin.safetensors", { modified: 9 }), lora(3, "/a/item 10.safetensors", { size: 5 }), lora(4, "/a/Item 9.safetensors", { modified: 9 })];
    const order = (sort: LoraSort) => sortLoras(all, sort, folders).map(({ sha256 }) => Number(sha256[0]));
    expect(relativePath("/z/loras/b/twin.safetensors", folders)).toBe("b/twin.safetensors");
    expect(order("name")).toEqual([4, 3, 2, 1]);
    expect(order("name-desc")).toEqual([2, 1, 3, 4]);
    expect(order("newest")).toEqual([2, 4, 3, 1]);
    expect(order("largest")).toEqual([3, 1, 2, 4]);
    expect(all.map(({ sha256 }) => sha256[0]).join("")).toBe("1234");
  });

  it("offers text formats, and says why one isn't available", () => {
    const known = [lora(1, "/a/blue.safetensors", { words: ["azulejo", "tile"], copies: ["/z/blue.safetensors"] }), lora(2, "/a/one/twin.safetensors", { words: ["tile"] }), lora(3, "/a/two/Twin.safetensors"), lora(4, "/a/odd:name.safetensors")];
    const formats = (mix: AppliedLora[]) => Object.fromEntries(copyFormats(mix, known, ({ words }) => words).map(({ id, text, why }) => [id, text ?? why]));
    const blue = use(1, "blue", 0.8500000000000001);
    expect(formats([blue, use(2, "twin", 1.4, { enabled: false })])).toEqual({ names: "blue: 0.85", paths: "/a/blue.safetensors", words: "azulejo, tile", tags: "<lora:blue:0.85>" });
    expect(formats([blue, use(2, "twin", 1, { versionName: "V1" })])).toEqual({ names: "blue: 0.85\ntwin V1: 1", paths: "/a/blue.safetensors\n/a/one/twin.safetensors", words: "azulejo, tile", tags: expect.stringMatching(/Several different files are named “twin”/) });
    expect(formats([use(4, "odd")])).toMatchObject({ words: expect.stringMatching(/No trigger words/), tags: expect.stringMatching(/can’t be used in a tag/) });
    expect(formats([use(9, "gone")])).toMatchObject({ names: "gone: 0.8", paths: expect.stringMatching(/missing/), tags: expect.stringMatching(/missing/) });
    expect(formats([])).toMatchObject({ names: expect.stringMatching(/No LoRA/), tags: expect.stringMatching(/No LoRA/) });
  });
});

describe("saved mixes", () => {
  const mix = (n: number, strength = 0.8) => ({ sha256: String(n).repeat(64), name: `lora ${n}`, strength, modelId: null, versionId: null, versionName: null });
  const open = () => new LoraPreferences(root);
  const file = () => path.join(root, "lora-prefs.json");

  it("keep their ID, order and strengths when they get another name", () => {
    const prefs = open();
    prefs.save("Wall", [mix(2, 1.4000000000000001), mix(1, 0.05)]);
    prefs.save("Floor", [mix(3)]);
    prefs.order("largest");
    const before = prefs.view().mixes.find(({ name }) => name === "Wall")!;
    prefs.rename(before.id, "  Big   wall ");
    for (const wrong of ["", "  ", "floor", "x".repeat(81), 5]) expect(() => prefs.rename(before.id, wrong)).toThrow(/name/);
    expect(() => prefs.rename("none", "x")).toThrow(/doesn't exist/);
    expect(() => prefs.order("random")).toThrow();
    prefs.rename(before.id, "big wall"); // its own name isn't a conflict
    const again = open().view();
    expect(again.mixes.find(({ id }) => id === before.id)).toEqual({ ...before, name: "big wall" });
    expect(again).toMatchObject({ sort: "largest", mixes: [{ name: "big wall" }, { name: "Floor" }] });
  });

  it("stay as they were when saving fails", () => {
    const prefs = open();
    prefs.save("Wall", [mix(1)]);
    const saved = readFileSync(file(), "utf8");
    mkdirSync(`${file()}.tmp`); // so the new file can't be written
    expect(() => prefs.rename(prefs.view().mixes[0].id, "New")).toThrow(/nothing changed/);
    expect(prefs.view().mixes[0].name).toBe("Wall");
    expect(readFileSync(file(), "utf8")).toBe(saved);
  });

  it("from version 0.4.5 get an ID once, and lose nothing", () => {
    const old = { view: "list", favorites: ["a".repeat(64)], mixes: [{ name: "Wall", loras: [mix(1, 1.35)] }] };
    writeFileSync(file(), JSON.stringify(old));
    const { mixes, ...rest } = open().view();
    expect(rest).toEqual({ view: "list", tiles: "medium", sort: "name", order: "recommended", individual: false, versions: {}, strengths: {}, favorites: old.favorites });
    expect(mixes).toEqual([{ id: expect.any(String), ...old.mixes[0] }]);
    expect(open().view().mixes).toEqual(mixes);
  });
});

describe("watching the LoRA folders", () => {
  it("waits for changes to finish, and refreshes once for all of them", async () => {
    let files: Record<string, string> = { a: "1" };
    const refresh = vi.fn(async () => {});
    const watch = new FolderWatch(async () => new Map(Object.entries(files)), refresh);
    const check = async (now: number, next = files) => {
      files = next;
      await watch.check(now);
      return refresh.mock.calls.length;
    };
    expect(await check(0)).toBe(0);
    expect(await check(1)).toBe(1); // what is there at first
    expect(await check(2)).toBe(1);
    expect(await check(3, { a: "2", b: "1" })).toBe(1);
    expect(await check(4, { a: "2", b: "2", c: "1" })).toBe(1);
    expect(await check(5)).toBe(2);
    expect(await check(6, { a: "2", c: "1" })).toBe(2);
    expect(await check(7)).toBe(3);
    expect(await check(8, { a: "9", c: "1" })).toBe(3); // replaced and put back at once
    expect(await check(9, { a: "2", c: "1" })).toBe(3);
    expect(await check(10)).toBe(3);
    // One file that never stops growing doesn't hold back the others forever.
    for (let n = 0; n < 12; n++) await check(1000 * n + 100, { a: "2", c: "1", d: "1", slow: String(n) });
    expect(refresh).toHaveBeenCalledTimes(4);
    refresh.mockRejectedValueOnce(new Error("busy"));
    files = {};
    await watch.check(20_000);
    await expect(watch.check(20_001)).rejects.toThrow("busy");
    expect(await check(20_002)).toBe(6); // tried again
    watch.close();
    expect(await check(20_003, { z: "1" })).toBe(6);
  });

  it("only runs while somebody looks", async () => {
    vi.useFakeTimers();
    try {
      const look = vi.fn(async () => new Map<string, string>());
      const watch = new FolderWatch(look, async () => {});
      watch.keep();
      await vi.advanceTimersByTimeAsync(30_000);
      expect(watch.running).toBe(false);
      const looked = look.mock.calls.length;
      expect(looked).toBeGreaterThan(3);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(look).toHaveBeenCalledTimes(looked);
      watch.keep();
      expect(watch.running).toBe(true);
      watch.close();
      watch.keep();
      expect(watch.running).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("follows real files: partial, finished, renamed, replaced, removed, and a drive that goes away", async () => {
    const drive = path.join(root, "Drive");
    const at = (name: string) => path.join(drive, name);
    const local = new LocalAi(path.join(root, "data"), path.join(root, "engine"), { home: path.join(root, "home"), loraFolder: drive });
    fakeCheckpoint(path.join(root, "data/models/a checkpoint.safetensors"));
    fakeLora(at("deep/er/one.safetensors"), "one");
    const wait = async () => {
      for (let n = 0; n < 2; n++) await local.watch.check();
      return local.loras.list().map(({ path: file }) => path.relative(drive, file));
    };
    local.look();
    const numbered = local.scan.view();
    expect(await wait()).toEqual(["deep/er/one.safetensors"]);

    const whole = readFileSync(fakeLora(path.join(root, "source.safetensors"), "two"));
    writeFileSync(at("two.safetensors.part"), whole);
    writeFileSync(at(".hidden.safetensors"), whole);
    writeFileSync(at("three.safetensors"), whole.subarray(0, whole.length - 5));
    expect(await wait()).toEqual(["deep/er/one.safetensors"]);
    renameSync(at("two.safetensors.part"), at("two.safetensors"));
    expect(await wait()).toEqual(["deep/er/one.safetensors", "two.safetensors"]);
    rmSync(at("three.safetensors"));
    renameSync(at("two.safetensors"), at("deep/renamed.safetensors"));
    writeFileSync(at("deep/renamed.json"), JSON.stringify({ trainedWords: ["later"] }));
    expect(await wait()).toEqual(["deep/er/one.safetensors", "deep/renamed.safetensors"]);
    expect(local.loras.list()[1].words).toEqual(["later"]);

    // A file that the app downloaded is no exception.
    const old = await local.loras.add(at("deep/renamed.safetensors"));
    fakeLora(at("deep/renamed.safetensors"), "replaced");
    expect(await wait()).toEqual(["deep/er/one.safetensors", "deep/renamed.safetensors"]);
    expect(local.loras.list().some(({ sha256 }) => sha256 === old)).toBe(false);

    const before = local.loras.list();
    renameSync(drive, path.join(root, "Unplugged"));
    expect(await wait()).toEqual([]);
    mkdirSync(drive);
    for (const name of ["deep/er/one.safetensors", "deep/renamed.safetensors"]) {
      mkdirSync(path.dirname(at(name)), { recursive: true });
      copyFileSync(path.join(root, "Unplugged", name), at(name)); // as if on another device number
    }
    expect(await wait()).toEqual(["deep/er/one.safetensors", "deep/renamed.safetensors"]);
    expect(local.loras.list().map(({ sha256 }) => sha256)).toEqual(before.map(({ sha256 }) => sha256));
    expect(local.scan.view()).toEqual(numbered);
    await local.close();
  });
});
