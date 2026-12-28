import { randomUUID } from "node:crypto";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import engineInfo from "../../../../desktop/engine.json";
import type { Provenance } from "../../jobs";
import { PRESETS, sizesFor } from "../../models";
import { inspectImage } from "../image";
import { SubmitRejected, type CheckResult, type ImageProvider } from "../providers/types";
import { ModelError } from "./checkpoint";
import type { FileHashes } from "./hashes";
import type { Uploads } from "../uploads";
import type { LoraLibrary } from "./loras";
import type { Entry, ModelRegistry } from "./registry";

export interface Device {
  id: string;
  name: string;
}

interface Run {
  /** The graphics card it runs on, and the memory it needs there, or null for the processor. */
  needs: { device: string; bytes: number } | null;
  args: string[];
  size: readonly [number, number];
  result: CheckResult;
  model: string;
  provenance: Provenance;
  loras: { file: string; name: string }[];
}

const MAX_LOG = 64 * 1024;
const HASH_LIMIT_MS = 30_000;
const LOOK_AGAIN_MS = 5000;
/** Memory that the engine works in, besides the model itself. */
const ROOM = 1.5e9;
const gigabytes = (bytes: number) => (bytes / 1e9).toFixed(1);
export const HELD = "Waiting for the graphics card: a LoRA is being trained. This image starts by itself afterwards.";

/** The engine reads this in a prompt and loads any path it names, so prompts must never contain it. */
export const LORA_TAG = /<\s*lora\s*:/i;
export const LORA_TAG_PROBLEM = "The prompt contains a <lora:…> tag, which isn't used here. Remove it, and choose the LoRA in the Model Library.";

export const INTERRUPTED = "Azulejo Studio closed before this image was finished. You can generate it again.";

/**
 * Runs stable-diffusion.cpp's sd-cli, one image at a time. Its options were
 * checked against the bundled build (see desktop/engine.json).
 */
export class LocalEngine implements ImageProvider {
  private readonly runs = new Map<string, Run>();
  private readonly queue: string[] = [];
  private active: { id: string; child: ChildProcess; stopped: boolean } | null = null;
  private devices: Promise<Device[]> | null = null;
  /** Holds the image being made. Private, and empty whenever nothing is running. */
  private readonly work: string;

  constructor(
    private readonly folder: string,
    private readonly registry: ModelRegistry,
    private readonly hashes: FileHashes,
    private readonly loras: Pick<LoraLibrary, "resolve">,
    private readonly uploads?: Pick<Uploads, "find">,
  ) {
    this.work = path.join(registry.folder, ".work");
    rmSync(this.work, { recursive: true, force: true }); // left by a crash
  }

  /** What this computer can run on. The CPU is always there. */
  listDevices(): Promise<Device[]> {
    return (this.devices ??= promisify(execFile)(path.join(this.folder, "sd-cli"), ["--list-devices"], { env: environment(), timeout: 30_000 })
      .then(({ stdout }) =>
        stdout.split("\n").flatMap((line) => {
          const [, id, name] = /^([A-Za-z]+\d*)\t(.+)$/.exec(line) ?? [];
          // llvmpipe is a graphics card emulated on the CPU: slower than using the CPU itself.
          return id && !/llvmpipe/i.test(name) ? [{ id, name }] : [];
        }),
      )
      .catch(() => [])
      .then((found) => (found.some(({ id }) => id === "CPU") ? found : [...found, { id: "CPU", name: "Processor" }])));
  }

  /** The first dedicated graphics card, otherwise the CPU. Built-in Intel graphics share memory and are often slower. */
  async automaticDevice(): Promise<Device> {
    const devices = await this.listDevices();
    return devices.find(({ id, name }) => id !== "CPU" && !/intel/i.test(name)) ?? devices.find(({ id }) => id === "CPU")!;
  }

  async submit(_requestId: string, input: Parameters<ImageProvider["submit"]>[1]) {
    const { settings } = input;
    if (!settings) throw new SubmitRejected("The settings for this image are missing.");
    if (LORA_TAG.test(input.prompt)) throw new SubmitRejected(LORA_TAG_PROBLEM);
    let model;
    let loras;
    try {
      model = this.registry.resolve(input.model);
      loras = this.loras.resolve(settings.loras ?? [], model.family);
    } catch (error) {
      throw new SubmitRejected(error instanceof ModelError ? error.message : "The model can't be read.");
    }
    const variant = model.variant ?? "standard";
    const size = sizesFor(model.family, variant)[input.aspectRatio];
    if (!size) throw new SubmitRejected("That model doesn't support this aspect ratio.");
    const { edit } = settings;
    const picture = edit && this.uploads?.find(edit.image);
    const mask = edit?.mask ? this.uploads?.find(edit.mask) : null;
    if (edit && (!picture || (edit.mask && !mask))) throw new SubmitRejected("The picture to change isn't here anymore. Choose it again.");
    const devices = await this.listDevices();
    const device = devices.find(({ id }) => id === this.registry.device) ?? (await this.automaticDevice());
    if (device.id === "CPU" && process.env.AZULEJO_REQUIRE_GPU === "separate") throw new SubmitRejected("This copy of the studio can't use the graphics card, so that it doesn't disturb your training. Make images in the main studio.");

    const id = `local_${randomUUID()}`;
    // The engine only learns names made here, which sort in the chosen order. They link to the checked files.
    const tags = loras.map(({ lora }, index) => `<lora:${alias(index)}:${Number(lora.strength.toFixed(3))}>`).join("");
    // A list of arguments, never a shell command, so nothing in a prompt can be run.
    const args = [
      "--backend", device.id,
      ...weights(model),
      ...(tags ? ["--lora-model-dir", path.join(this.work, id, "loras")] : []),
      "-p", input.prompt + tags,
      ...(settings.negativePrompt && PRESETS[variant].negative ? ["-n", settings.negativePrompt] : []),
      ...(picture ? ["-i", picture.path, "--strength", String(edit!.strength)] : []),
      ...(mask ? ["--mask", mask.path] : []),
      "-W", String(size[0]),
      "-H", String(size[1]),
      "--steps", String(settings.steps),
      // FLUX dev takes its guidance as an input instead of comparing two predictions.
      ...(variant === "flux-dev" ? ["--cfg-scale", "1", "--guidance", String(settings.guidance)] : ["--cfg-scale", String(settings.guidance)]),
      ...(settings.sampler ? ["--sampling-method", settings.sampler] : []),
      ...(PRESETS[variant].scheduler ? ["--scheduler", PRESETS[variant].scheduler] : []),
      "--seed", String(settings.seed ?? 0),
      "--disable-image-metadata",
      "-o", "output.png",
    ];
    const provenance: Provenance = {
      file: model.path,
      sha256: this.hashes.peek(model.path),
      repo: model.source?.repo ?? null,
      revision: model.source?.revision ?? null,
      engine: `${engineInfo.name} ${engineInfo.release}`,
      backend: null,
      ...(loras.length > 0 && { loras: loras.map(({ lora, file }) => ({ sha256: lora.sha256, file, tensors: null })) }),
    };
    const needs = device.id === "CPU" ? null : { device: device.name, bytes: model.size + ROOM };
    this.runs.set(id, { needs, args, size, model: model.path, provenance, loras: loras.map(({ lora, file }) => ({ file, name: lora.name })), result: { state: "queued" } });
    this.queue.push(id);
    this.next();
    return { providerJobId: id, device: device.name, provenance };
  }

  async check(id: string): Promise<CheckResult> {
    // Runs live in memory only: an unknown one belonged to a session that ended.
    const run = this.runs.get(id);
    if (!run) return { state: "failed", message: INTERRUPTED };
    return run.result.state === "queued" && this.hold() ? { state: "queued", message: HELD } : run.result;
  }

  cancel(id: string) {
    this.runs.delete(id);
    const waiting = this.queue.indexOf(id);
    if (waiting >= 0) this.queue.splice(waiting, 1);
    if (this.active?.id === id) this.stop();
  }

  release(id: string) {
    this.runs.delete(id);
  }

  close() {
    this.queue.length = 0;
    this.stop();
    rmSync(this.work, { recursive: true, force: true });
  }

  private stop() {
    if (!this.active) return;
    this.active.stopped = true;
    this.active.child.kill("SIGKILL"); // it keeps nothing worth saving
  }

  /** Names the exact file that was used. The first time, that means reading all of it. */
  private async identify({ model, provenance }: Run, backend: string | null, used: LoraReport): Promise<Provenance> {
    const late = new Promise<null>((resolve) => setTimeout(resolve, HASH_LIMIT_MS, null).unref());
    const sha256 = await Promise.race([this.hashes.of(model).catch(() => null), late]);
    return { ...provenance, sha256, backend, ...(provenance.loras && { loras: provenance.loras.map((each) => ({ ...each, tensors: used.applied.get(each.file) ?? null })) }) };
  }

  /** Images wait while this is true, because something else needs the graphics card. */
  hold: () => boolean = () => false;

  get working() {
    return this.active !== null;
  }

  /** Call when `hold` may have changed. */
  wake() {
    this.next();
  }

  /** The memory of a graphics card in bytes, or null when that can't be known. */
  memory: (device: string) => Promise<{ free: number; total: number } | null> = async () => null;
  private looking = false;

  private next() {
    if (this.active || this.looking || this.hold() || this.queue.length === 0) return;
    const first = this.runs.get(this.queue[0])!;
    if (!first.needs) return this.start();
    const { device, bytes } = first.needs;
    this.looking = true;
    void this.memory(device).catch(() => null).then((found) => {
      this.looking = false;
      // Another program can take the memory at any time, but starting without enough of it always fails.
      // A model that never fits is the engine's to refuse, not something to wait for.
      if (!found || found.free >= Math.min(bytes, found.total * 0.9)) return this.runs.get(this.queue[0]) === first ? this.start() : this.next();
      first.result = { state: "queued", message: `Waiting for graphics memory: ${gigabytes(found.free)} GB are free, and this model needs about ${gigabytes(bytes)} GB. Another program is using the rest.` };
      setTimeout(() => this.next(), LOOK_AGAIN_MS).unref();
    });
  }

  private start() {
    if (this.active || this.hold()) return;
    const id = this.queue.shift();
    if (!id) return;
    const run = this.runs.get(id)!;
    const work = path.join(this.work, id);
    mkdirSync(path.join(work, "loras"), { recursive: true, mode: 0o700 });
    run.loras.forEach(({ file }, index) => symlinkSync(file, path.join(work, "loras", `${alias(index)}.safetensors`)));
    // setpriv makes Linux end the engine with this process, even if this process crashes.
    const child = spawn("/usr/bin/setpriv", ["--pdeathsig", "KILL", "--", path.join(this.folder, "sd-cli"), ...run.args], {
      cwd: work,
      env: environment(),
      stdio: ["ignore", "pipe", "pipe"],
    });
    const active = { id, child, stopped: false };
    this.active = active;
    run.result = { state: "processing", message: "Loading the model." };

    let log = "";
    let line = "";
    let backend: string | null = null;
    const used = new LoraReport();
    const read = (chunk: Buffer) => {
      log = (log + chunk.toString()).slice(-MAX_LOG);
      const lines = (line + chunk.toString()).split(/[\r\n]+/);
      line = lines.pop()!.slice(-MAX_LOG);
      lines.forEach((each) => used.read(each));
      backend ??= /attention auto: (\w+) ->/.exec(log)?.[1] ?? null; // what the engine says it is using
      // Sampling steps are measured in iterations; loading, which looks alike, in megabytes.
      const step = [...chunk.toString().matchAll(/(\d+)\/(\d+) -\s+[\d.]+(?:it\/s|s\/it)/g)].at(-1);
      if (step && run.result.state === "processing") {
        run.result = { state: "processing", message: step[1] === step[2] ? "Finishing the image." : `Step ${step[1]} of ${step[2]}.` };
      }
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);

    let settled = false;
    const finish = (code: number | null, signal: NodeJS.Signals | null) => {
      if (settled) return;
      settled = true;
      used.read(line);
      if (!active.stopped) {
        const skipped = code === 0 ? used.problem(run.loras) : null;
        if (skipped) console.error("[azulejo] a LoRA wasn't fully applied, so the image was discarded:", used.details.slice(-4).join("\n") || "the engine never mentioned it");
        run.result = skipped
          ? { state: "failed", message: skipped }
          : conclude(path.join(work, "output.png"), run.size, log, code, signal, () => this.identify(run, backend, used));
      }
      rmSync(work, { recursive: true, force: true });
      this.active = null;
      this.next();
    };
    child.once("error", () => finish(null, null));
    child.once("close", finish); // after all of its output has arrived
    child.once("exit", (code, signal) => active.stopped && finish(code, signal));
  }
}

const alias = (index: number) => `a${String(index + 1).padStart(2, "0")}`;

/**
 * What the engine says about adapters. It finishes "successfully" without one it
 * can't find, or with only the parts that happen to fit, so its word is checked.
 */
export class LoraReport {
  /** Weights used per file. */
  readonly applied = new Map<string, number>();
  readonly details: string[] = [];

  read(line: string) {
    const used = /\((\d+) \/ \d+\) LoRA tensors have been applied, lora_file_path = (.+?)(?: --- \S+)?$/.exec(line);
    if (used) this.applied.set(used[2], (this.applied.get(used[2]) ?? 0) + Number(used[1]));
    else if (/can not found lora|invalid lora|incompatible LoRA tensors|has no matching model weights/i.test(line)) this.details.push(line);
  }

  problem(wanted: { file: string; name: string }[]): string | null {
    if (wanted.length === 0) return null;
    const missing = wanted.filter(({ file }) => !this.applied.get(file)).map(({ name }) => name);
    if (missing.length > 0) return `The engine didn't apply ${missing.join(", ")}, so the image was discarded. Remove that LoRA, or choose another model.`;
    return this.details.length > 0 ? "A LoRA doesn't fit this model and was only partly applied, so the image was discarded. Remove it, or choose another model." : null;
  }
}

function conclude(file: string, size: readonly [number, number], log: string, code: number | null, signal: NodeJS.Signals | null, identify: () => Promise<Provenance>): CheckResult {
  if (code === 0) {
    try {
      const bytes = readFileSync(file);
      const info = inspectImage(bytes);
      if (info?.ext === "png" && info.width === size[0] && info.height === size[1]) return { state: "completed", load: async () => bytes, identify };
    } catch {}
  }
  const errors = log.split(/[\r\n]+/).filter((line) => line.startsWith("[E]"));
  console.error("[azulejo] local engine failed:", signal ?? code, errors.slice(-4).join("\n") || "no details");
  return { state: "failed", message: explain(log, signal) };
}

function explain(log: string, signal: NodeJS.Signals | null) {
  if (signal === "SIGKILL" || /out of memory|failed to allocate|OutOf(Device|Host)Memory|bad_alloc|memory precheck|workspace allocation/i.test(log)) {
    return "There wasn't enough memory for this image. Close other programs, choose a smaller model, or change the device in Settings.";
  }
  if (/LoRA '.*' has no matching model weights/.test(log)) return "A LoRA doesn't fit this model. Remove it, or choose another model.";
  if (/cannot read model family|unknown format|unsupported model/i.test(log)) {
    return "The engine can't use this model file. Choose a complete Stable Diffusion 1.x or SDXL checkpoint.";
  }
  if (/vulkan|device lost/i.test(log.split(/[\r\n]+/).filter((line) => line.startsWith("[E]")).join("\n"))) {
    return "The graphics card stopped working on this image. Try again, or choose the processor in Settings.";
  }
  return "The local engine stopped with an error. Details are in the log.";
}

const weights = ({ path: file, parts }: Entry) =>
  parts ? ["--diffusion-model", file, "--clip_l", parts.clip_l, "--t5xxl", parts.t5xxl, "--vae", parts.vae] : ["-m", file];

/** Only what the engine needs: no API key, and nothing that could change which code it loads. */
function environment(): NodeJS.ProcessEnv {
  const env: Record<string, string> = {};
  for (const name of ["PATH", "HOME", "LANG", "XDG_CACHE_HOME", "XDG_RUNTIME_DIR"]) {
    const value = process.env[name];
    if (value) env[name] = value;
  }
  return env as NodeJS.ProcessEnv;
}
