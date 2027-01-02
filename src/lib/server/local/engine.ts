import { randomUUID } from "node:crypto";
import { execFile, type ChildProcess } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import engineInfo from "../../../../desktop/engine.json";
import type { FaceCheck, Problem, Provenance } from "../../jobs";
import { PRESETS, SCENE_TRIES, sizesFor } from "../../models";
import { inspectImage } from "../image";
import { spawnBound } from "../platform";
import { SubmitRejected, type CheckResult, type ImageProvider } from "../providers/types";
import { ModelError } from "./checkpoint";
import type { FileHashes } from "./hashes";
import type { Uploads } from "../uploads";
import type { Card } from "../card";
import type { LoraLibrary } from "./loras";
import { macOptions, macProfile, macSize, type MacProfile } from "./mac";
import { BODY_CHANGE, bodyChange, bodyOf, cut, expected, FACE_CHANGE, GENTLE_CHANGE, headOf, inOrder, isClose, JOIN_CHANGE, layout, LAYOUT_CHANGE, maskFile, maskOf, misplaced, putBack, shown, type Box } from "./people";
import type { Entry, ModelRegistry } from "./registry";
import { type Ram, readRam, sizeOf, toStart, watchRam } from "./ram";
import { Resident } from "./resident";
import { fits, layOver, type Marks } from "./same";

export interface Device {
  id: string;
  name: string;
}

interface Run {
  /** The graphics card it runs on, and the memory it needs there, or null for the processor. */
  needs: { device: string; bytes: number } | null;
  /** What to start for one pass. Most pictures need only one. */
  args: (pass: Pass) => string[];
  /** The same for the server that keeps its model loaded, or null when this picture can't use it. */
  server: { key: string; args: string[]; body: (pass: Pass) => Promise<object> } | null;
  /** Whether there is room to keep the model loaded, or so little that the engine has to save memory. */
  room: "plenty" | "enough" | "little";
  /** How often it had to wait for memory. */
  waited: number;
  passes: Pass[];
  /** How many scenes may be made until one shows everybody. */
  tries: number;
  /** What is avoided where a pass says nothing else. */
  negative: string;
  /** Black and white, without a trace of color. */
  mono: boolean;
  size: readonly [number, number];
  result: CheckResult;
  model: string;
  provenance: Provenance;
  loras: Adapter[];
  /** For an invented character: the pass over her face, and whose profile picture it begins with. */
  face: { pass: Pass; keep: { woman: string; who: string } | null; /** Another picture to take her face from. */ from: string | null } | null;
}

/** A face, with the points that `layOver` needs where the finder knows them. */
export type Found = Box & { marks?: Marks };
type Adapter = { sha256: string; file: string; name: string; strength: number };

/** One start of the engine. */
interface Pass {
  prompt: string;
  loras: Adapter[];
  size: readonly [number, number];
  /** For somebody close to the camera. */
  wide?: readonly [number, number];
  steps: number;
  seed: number;
  /** A picture to start from, and how much of it may change. */
  from: { file: string; mask: string | null; change: number } | null;
  /** Whom this pass paints, over the scene. "join" goes over the whole picture. */
  person: { at: number; name: string; what: "body" | "join" | "face" } | null;
  /** Instead of what is avoided in the rest of the picture. */
  negative?: string;
}

interface Active {
  id: string;
  child: ChildProcess | null;
  stopped: boolean;
}

interface Said {
  code: number | null;
  signal: NodeJS.Signals | null;
  log: string;
  backend: string | null;
}

/**
 * How long a model stays loaded after the last picture. It is off unless AZULEJO_KEEP_MODEL is set: this release of
 * sd-server never gives back all of its memory, and once grew to 54 GB with LoRAs until the computer froze.
 */
const keepSeconds = () => { const chosen = Number(process.env.AZULEJO_KEEP_MODEL || 0); return Number.isFinite(chosen) ? Math.min(Math.max(chosen, 0), 3600) : 0; };
/** Above the first size, a server that keeps its model is replaced after a picture. Above the second it is stopped at once. */
const REPLACE = 8e9, MOST = 12e9;

const CHANGE = { body: BODY_CHANGE, join: JOIN_CHANGE, face: FACE_CHANGE };
const MAX_LOG = 64 * 1024;
const HASH_LIMIT_MS = 30_000;
const LOOK_AGAIN_MS = 5000;
/** Memory that the engine works in, besides the model itself. */
const ROOM = 1.5e9;
/**
 * What the engine needs besides the model while it keeps it loaded. Without a limit it also keeps copies that it
 * doesn't need, up to 15 GB. With this one, an RTX 4090 Laptop made the same pictures in the same time in 10.3 GiB.
 */
const KEEP_ROOM = 4e9;
const budget = (bytes: number) => ["--max-vram", String(Math.ceil((bytes + KEEP_ROOM - 1e9) / 1024 ** 3))];
/** With SAVING, pictures of SDXL's sizes were made in 4.2 GiB, and took about 8 seconds more. */
const LITTLE_ROOM = 5e9;
const SAVING = ["--max-vram", "4", "--vae-tiling"];
const PATIENCE = 3;
const OUT_OF_MEMORY = /out of memory|failed to allocate|OutOf(Device|Host)Memory|bad_alloc|kIOGPUCommandBufferCallbackErrorOutOfMemory|memory precheck|workspace allocation/i;
const gigabytes = (bytes: number) => (bytes / 1e9).toFixed(1);
export const HELD = "Waiting for the graphics card: a LoRA is being trained or a video is being made. This image starts by itself afterwards.";

/** The engine reads this in a prompt and loads any path it names, so prompts must never contain it. */
export const LORA_TAG = /<\s*lora\s*:/i;
export const LORA_TAG_PROBLEM = "The prompt contains a <lora:…> tag, which isn't used here. Remove it, and choose the LoRA in the Model Library.";

export const INTERRUPTED = "Open Generative AI closed before this image was finished. You can generate it again.";

/**
 * Runs stable-diffusion.cpp, one image at a time: its server while there is memory to
 * keep the model loaded, and otherwise sd-cli, once per pass. Its options were checked against the bundled build (see desktop/engine.json).
 */
export class LocalEngine implements ImageProvider {
  private readonly runs = new Map<string, Run>();
  private readonly queue: string[] = [];
  private active: Active | null = null;
  private devices: Promise<Device[]> | null = null;
  /** Holds the image being made. Private, and empty whenever nothing is running. */
  private readonly work: string;
  /** Keeps the last model in the graphics memory for a while, so that the next picture doesn't have to load it. */
  private readonly resident: Resident;
  private rest: NodeJS.Timeout | null = null;

  constructor(
    private readonly folder: string,
    private readonly registry: ModelRegistry,
    private readonly hashes: FileHashes,
    private readonly loras: Pick<LoraLibrary, "resolve">,
    private readonly uploads?: Pick<Uploads, "find">,
    /** Only on a Mac: how to stay within the memory that everything shares there. */
    readonly mac: MacProfile | null = process.platform === "darwin" ? macProfile() : null,
  ) {
    this.work = path.join(registry.folder, ".work");
    rmSync(this.work, { recursive: true, force: true }); // left by a crash
    this.resident = new Resident(path.join(folder, "sd-server"), path.join(this.work, "loaded"), environment, (child) => watchRam(child, () => this.ram(), MOST, (pid) => this.size(pid)));
  }

  /** What this computer can run on. The CPU is always there. */
  listDevices(): Promise<Device[]> {
    return (this.devices ??= promisify(execFile)(path.join(this.folder, "sd-cli"), ["--list-devices"], { env: environment(), timeout: 30_000 })
      .then(({ stdout }) =>
        stdout.split("\n").flatMap((line) => {
          const [, id, name] = /^([A-Za-z]+\d*)\t(.+)$/.exec(line) ?? [];
          // llvmpipe is a graphics card emulated on the CPU: slower than using the CPU itself.
          return id && id !== "BLAS" && !/llvmpipe/i.test(name) ? [{ id, name }] : [];
        }),
      )
      // Built-in Intel graphics draw the desktop, which froze when the engine kept them busy. Next to a real card they aren't offered.
      .then((found) => (found.some(isDedicated) ? found.filter((each) => !isBuiltIn(each)) : found))
      .catch(() => [])
      .then((found) => (found.some(({ id }) => id === "CPU") ? found : [...found, { id: "CPU", name: "Processor" }])));
  }

  /** The first dedicated graphics card, otherwise the CPU. Built-in Intel graphics share memory and are often slower. */
  async automaticDevice(): Promise<Device> {
    const devices = await this.listDevices();
    return devices.find(isDedicated) ?? devices.find(({ id }) => id === "CPU")!;
  }

  async submit(_requestId: string, input: Parameters<ImageProvider["submit"]>[1]) {
    const { settings } = input;
    if (this.off) throw new SubmitRejected(this.off);
    if (!settings) throw new SubmitRejected("The settings for this image are missing.");
    if (LORA_TAG.test(input.prompt) || LORA_TAG.test(settings.face?.prompt ?? "")) throw new SubmitRejected(LORA_TAG_PROBLEM);
    const find = <T>(problem: Problem, look: () => T): T => {
      try {
        return look();
      } catch (error) {
        throw new SubmitRejected(error instanceof ModelError ? error.message : problem === "lora" ? "A LoRA can't be read." : "The model can't be read.", problem);
      }
    };
    const model = find("model", () => this.registry.resolve(input.model));
    const loras = find("lora", () => this.loras.resolve(settings.loras ?? [], model.family));
    const variant = model.variant ?? "standard";
    const { edit } = settings;
    // A picture that is changed arrives in the full size already.
    const mac = this.mac;
    const fit = (size: readonly [number, number]) => (mac && !edit ? macSize(mac, model.family, size) : size);
    const chosen = sizesFor(model.family, variant)[input.aspectRatio];
    if (!chosen) throw new SubmitRejected("That model doesn't support this aspect ratio.", "model");
    const size = fit(chosen);
    if (mac && model.size > mac.largest) throw new SubmitRejected(`This model has ${gigabytes(model.size)} GB, which is too much for this Mac's memory. Choose a smaller one, such as an SDXL or Stable Diffusion 1.5 model, or make the picture on your remote computer.`, "memory");
    const picture = edit && this.uploads?.find(edit.image);
    const mask = edit?.mask ? this.uploads?.find(edit.mask) : null;
    if (edit && (!picture || (edit.mask && !mask))) throw new SubmitRejected("The picture to change isn't here anymore. Choose it again.");
    const own = settings.face?.from ? this.uploads?.find(settings.face.from) : null;
    if (settings.face?.from && !own) throw new SubmitRejected("The photograph with her face isn't here anymore. Choose it again.");
    const devices = await this.listDevices();
    const device = devices.find(({ id }) => id === this.registry.device) ?? (await this.automaticDevice());
    if (device.id === "CPU" && process.env.AZULEJO_REQUIRE_GPU === "separate") throw new SubmitRejected("This copy of the studio can't use the graphics card, so that it doesn't disturb your training. Make images in the main studio.");

    const id = `local_${randomUUID()}`;
    // The engine only learns names made here, which sort in the chosen order. They link to the checked files.
    // A list of arguments, never a shell command, so nothing in a prompt can be run.
    const args = ({ prompt, loras, size, steps, seed, from, negative = settings.negativePrompt }: Pass) => [
      "--backend", device.id,
      ...(mac ? macOptions(mac, model.family, device.id) : []),
      ...weights(model),
      ...(loras.length > 0 ? ["--lora-model-dir", path.join(this.work, id, "loras")] : []),
      "-p", prompt + loras.map(({ strength }, index) => `<lora:${alias(index)}:${Number(strength.toFixed(3))}>`).join(""),
      ...(negative && PRESETS[variant].negative ? ["-n", negative] : []),
      ...(from ? ["-i", from.file, "--strength", String(from.change)] : []),
      ...(from?.mask ? ["--mask", from.mask] : []),
      "-W", String(size[0]),
      "-H", String(size[1]),
      "--steps", String(steps),
      // FLUX dev takes its guidance as an input instead of comparing two predictions.
      ...(variant === "flux-dev" ? ["--cfg-scale", "1", "--guidance", String(settings.guidance)] : ["--cfg-scale", String(settings.guidance)]),
      ...(settings.sampler ? ["--sampling-method", settings.sampler] : []),
      ...(PRESETS[variant].scheduler ? ["--scheduler", PRESETS[variant].scheduler] : []),
      "--seed", String(seed),
      "--disable-image-metadata",
      "-o", "output.png",
    ];
    const keeps = keepSeconds() > 0 && !mac && device.id !== "CPU" && !model.parts && this.resident.available;
    const server: Run["server"] = keeps ? {
      key: `${device.id} ${model.path}`,
      args: ["--backend", device.id, ...budget(model.size), ...weights(model)],
      body: async ({ prompt, loras, size, steps, seed, from, negative = settings.negativePrompt }) => ({
        prompt,
        negative_prompt: negative && PRESETS[variant].negative ? negative : "",
        width: size[0], height: size[1], seed,
        ...(from && { init_image: readFileSync(from.file).toString("base64"), strength: from.change }),
        ...(from?.mask && { mask_image: readFileSync(from.mask).toString("base64") }),
        lora: await Promise.all(loras.map(async ({ sha256, file, strength }) => ({ path: await this.resident.lora(sha256, file), multiplier: Number(strength.toFixed(3)) }))),
        sample_params: { sample_steps: steps, ...(settings.sampler && { sample_method: settings.sampler }), ...(PRESETS[variant].scheduler && { scheduler: PRESETS[variant].scheduler }), guidance: { txt_cfg: settings.guidance } },
        embed_image_metadata: false, output_format: "png",
      }),
    } : null;
    const provenance: Provenance = {
      file: model.path,
      sha256: this.hashes.peek(model.path),
      repo: model.source?.repo ?? null,
      revision: model.source?.revision ?? null,
      engine: `${engineInfo.name} ${engineInfo.release}`,
      backend: null,
      ...(loras.length > 0 && { loras: loras.map(({ lora, file }) => ({ sha256: lora.sha256, file, tensors: null })) }),
    };
    const adapters: Adapter[] = loras.map(({ lora, file }) => ({ sha256: lora.sha256, file, name: lora.name, strength: lora.strength }));
    const { people = [] } = settings;
    const seed = settings.seed ?? 0;
    // Whoever gets a pass of her own has no part in the others, so nobody's features spread.
    const alone = people.length === 1;
    const personal = new Set(alone ? [] : people.flatMap(({ lora, extras }) => [lora, ...extras]));
    const shared = adapters.filter(({ sha256 }) => !personal.has(sha256));
    const sizes = sizesFor(model.family, variant);
    const passes: Pass[] = [
      { prompt: input.prompt, loras: shared, size, steps: settings.steps, seed, from: picture ? { file: picture.path, mask: mask?.path ?? null, change: edit!.strength } : null, person: null },
      ...(alone ? (["face"] as const) : (["body", "join", "face"] as const)).flatMap((what) => what === "join" ? (people.length > 0 ? [{ prompt: input.prompt, loras: shared, size, steps: settings.steps, seed: (seed + 99) % 4294967296, from: null, person: { at: 0, name: "", what } }] : []) : people.map((person, at): Pass => ({
        prompt: what === "face" ? person.face : person.prompt,
        loras: adapters.filter(({ sha256 }) => sha256 === person.lora || person.extras.includes(sha256) || shared.some((each) => each.sha256 === sha256)),
        size: fit(what === "face" ? sizes["1:1"] : sizes["2:3"]), wide: fit(sizes["1:1"]),
        steps: settings.steps, seed: (seed + 1 + at) % 4294967296, from: null, person: { at, name: person.name, what },
      }))),
    ];
    const needs = device.id === "CPU" ? null : { device: device.name, bytes: model.size + ROOM };
    const face: Run["face"] = settings.face && !mask && people.length === 0
      ? { from: own?.path ?? null, keep: settings.face.keep && input.woman ? { woman: input.woman.id, who: settings.face.who } : null, pass: { prompt: settings.face.prompt, negative: settings.face.negative, loras: shared, size: sizes["1:1"], steps: settings.steps, seed: settings.face.seed ?? (seed + 1) % 4294967296, from: null, person: null } }
      : null;
    this.runs.set(id, { face, needs, args, server: face ? null : server, room: "enough", waited: 0, mono: settings.mono === true, tries: settings.tries ?? SCENE_TRIES.usual, negative: settings.negativePrompt, passes, size, model: model.path, provenance, loras: adapters, result: { state: "queued" } });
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
    if (waiting === 0 && !this.active) this.card?.leave("picture"); // it may have been waiting for Fooocus
    if (this.active?.id === id) this.stop();
  }

  release(id: string) {
    this.runs.delete(id);
  }

  close() {
    this.queue.length = 0;
    this.stop();
    void this.letGo();
    rmSync(this.work, { recursive: true, force: true });
  }

  private stop() {
    if (!this.active) return;
    this.active.stopped = true;
    this.active.child?.kill("SIGKILL"); // it keeps nothing worth saving
  }

  /** Names the exact file that was used. The first time, that means reading all of it. */
  private async identify({ model, provenance }: Run, backend: string | null, used: LoraReport): Promise<Provenance> {
    const late = new Promise<null>((resolve) => setTimeout(resolve, HASH_LIMIT_MS, null).unref());
    const sha256 = await Promise.race([this.hashes.of(model).catch(() => null), late]);
    return { ...provenance, sha256, backend, ...(provenance.loras && { loras: provenance.loras.map((each) => ({ ...each, tensors: used.applied.get(each.file) ?? null })) }) };
  }

  /** Why no model may run at all, or null. */
  off: string | null = null;

  /** Images wait while this is true, because something else needs the graphics card. */
  hold: () => boolean = () => false;

  get working() {
    return this.active !== null;
  }

  /** Shared with Fooocus, a separate program. Null where there is no Fooocus. */
  card: Pick<Card, "take" | "leave"> | null = null;

  /** Call when `hold` may have changed. */
  wake() {
    this.next();
  }

  /** Gives back the memory of a model that is only kept for the next picture. */
  async letGo() {
    if (this.rest) clearTimeout(this.rest);
    this.rest = null;
    await this.resident.stop();
  }

  /** The memory of a graphics card in bytes, or null when that can't be known. */
  memory: (device: string) => Promise<{ free: number; total: number } | null> = async () => null;
  /** The computer's own memory, and what a process uses of it. */
  ram: () => Ram | null = () => readRam();
  size: (pid: number) => number = sizeOf;
  private looking = false;

  /** Finds the faces in a picture, or answers null when this computer can't. With `wanted`, it looks closer when there are fewer. */
  faces: (file: string, wanted?: number) => Promise<Found[] | null> = async () => null;

  /** The profile picture of an invented character, or null while there is none that shows her as `who` says. */
  portrait: (woman: string, who: string) => Promise<Buffer | null> = async () => null;

  private next() {
    if (this.active || this.looking || this.hold() || this.queue.length === 0) return;
    const first = this.runs.get(this.queue[0])!;
    const ram = this.ram();
    if (ram && ram.available < toStart(ram)) {
      first.result = { state: "queued", message: `Waiting for memory: ${gigabytes(ram.available)} GB of this computer's memory are free, and ${gigabytes(toStart(ram))} GB are needed so that it doesn't freeze. Close other programs.` };
      void this.letGo().then(() => setTimeout(() => this.next(), LOOK_AGAIN_MS).unref());
      return;
    }
    if (!first.needs) return this.start();
    const { device, bytes } = first.needs;
    this.looking = true;
    if (this.rest) clearTimeout(this.rest);
    this.rest = null;
    const loaded = this.resident.key !== null && this.resident.key === first.server?.key;
    const look = async () => {
      if (this.card && !(await this.card.take("picture", (message) => { if (first.result.state === "queued") first.result = { state: "queued", message }; }))) return "taken";
      if (loaded) return null;
      await this.resident.stop(); // another model needs its place
      return this.memory(device).catch(() => null);
    };
    void look().then((found) => {
      this.looking = false;
      if (found === "taken") return void setTimeout(() => this.next(), 1000).unref();
      if (this.hold()) return this.card?.leave("picture"); // whoever holds the card wakes this up again
      if (this.runs.get(this.queue[0]) !== first) { // it was canceled in the meantime
        this.card?.leave("picture");
        return this.next();
      }
      first.room = loaded || (found && found.free >= bytes - ROOM + KEEP_ROOM + 0.5e9) ? "plenty" : "enough";
      // Another program can take the memory at any time, but starting without enough of it always fails.
      // A model that never fits is the engine's to refuse, not something to wait for.
      if (!found || found.free >= Math.min(bytes, found.total * 0.9)) return this.start();
      // Slowly is better than never. A Mac's options save memory already.
      if (!this.mac && ++first.waited > PATIENCE && found.free >= LITTLE_ROOM) {
        first.room = "little";
        return this.start();
      }
      this.card?.leave("picture");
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
    const active = { id, child: null as ChildProcess | null, stopped: false };
    this.active = active;
    run.result = { state: "processing", message: "Loading the model." };
    const done = (result: CheckResult | null) => {
      if (result) run.result = result.state === "completed" && run.mono ? { ...result, load: async () => grey(await result.load()) } : result;
      rmSync(work, { recursive: true, force: true });
      this.active = null;
      this.card?.leave("picture");
      const pid = this.resident.child?.pid;
      if (pid !== undefined && this.size(pid) > REPLACE) void this.letGo(); // whatever it kept is gone with it
      this.next();
      if (!this.active && this.resident.key !== null) {
        if (this.rest) clearTimeout(this.rest);
        this.rest = setTimeout(() => void (this.active || this.letGo()), keepSeconds() * 1000);
        this.rest.unref();
      }
    };
    const used = new LoraReport();
    if (run.passes.length > 1 || run.face) {
      void (run.face ? this.refined(run, run.face, active, work, used) : this.several(run, active, work, used)).then(done, (error: unknown) => {
        if (!active.stopped) console.error("[azulejo] a picture in several passes failed:", error instanceof Error ? error.message : "unknown error");
        done(active.stopped ? null : { state: "failed", message: "This picture couldn't be put together. Details are in the log.", problem: "engine" });
      });
      return;
    }
    void this.once(run, active, work, run.passes[0], used, (step, steps) => (step === steps ? "Finishing the image." : `Step ${step} of ${steps}.`)).then(({ code, signal, log, backend }) => {
      if (active.stopped) return done(null);
      done(this.skipped(run.loras, code, used) ?? conclude(path.join(work, "output.png"), run.size, log, code, signal, () => this.identify(run, backend, used)));
    });
  }

  private skipped(loras: Adapter[], code: number | null, used: LoraReport): CheckResult | null {
    const skipped = code === 0 ? used.problem(loras) : null;
    if (skipped) console.error("[azulejo] a LoRA wasn't fully applied, so the image was discarded:", used.details.slice(-4).join("\n") || "the engine never mentioned it");
    return skipped ? { state: "failed", message: skipped, problem: "lora" } : null;
  }

  /**
   * The picture first, and then her face once more at full detail: in a picture of half of her or more, it has too few
   * points for the color of her eyes and for her age. With her profile picture, that pass begins with her own face.
   * Whatever is missing for it, the picture itself is always good to have.
   */
  private async refined(run: Run, { pass, keep, from }: NonNullable<Run["face"]>, active: Active, work: string, used: LoraReport): Promise<CheckResult | null> {
    const [scene] = run.passes;
    const length = Math.max(1, Math.floor(pass.steps * FACE_CHANGE));
    const first = scene.from ? Math.max(1, Math.floor(scene.steps * scene.from.change)) : scene.steps; // from a picture, only a part of the steps is needed
    const total = first + length;
    let backend: string | null = null;
    const paint = async (each: Pass, before: number, steps: number, about: string): Promise<Buffer | CheckResult | null> => {
      const said = await this.once(run, active, work, each, used, (step, of) => `Step ${Math.min(total, before + Math.round((step / of) * steps))} of ${total}: ${about}.`);
      if (active.stopped) return null;
      backend ??= said.backend;
      const problem = this.skipped(each.loras, said.code, used);
      if (problem) return problem;
      const result = conclude(path.join(work, "output.png"), each.size, said.log, said.code, said.signal, async () => run.provenance);
      return result.state === "completed" ? result.load() : result;
    };
    const finished = (bytes: Buffer): CheckResult => ({ state: "completed", load: async () => bytes, identify: () => this.identify(run, backend, used) });
    const largest = async (bytes: Buffer, name: string) => {
      const file = path.join(work, name);
      writeFileSync(file, bytes, { mode: 0o600 });
      const found = await this.faces(file).catch(() => null);
      return found?.toSorted((a, b) => b.width * b.height - a.width * a.height)[0] ?? null;
    };

    const made = await paint(scene, 0, first, "the photograph");
    if (!Buffer.isBuffer(made)) return made;
    try {
      const face = await largest(made, "scene.png");
      if (active.stopped) return null;
      if (!face) return finished(made);
      let picture = made;
      const own = !face.marks ? null : from ? readFileSync(from) : keep ? await this.portrait(keep.woman, keep.who) : null;
      if (own && face.marks) {
        const { default: sharp } = await import("sharp");
        const profile = await sharp(own).removeAlpha().png().toBuffer(); // the finder reads the same points as the picture is made of
        const hers = await largest(profile, "profile.png");
        if (active.stopped) return null;
        if (hers?.marks && fits(hers.marks, face.marks)) picture = await layOver(made, { ...face, marks: face.marks }, profile, { ...hers, marks: hers.marks });
      }
      const part = headOf([face], 0, run.size, pass.size);
      const [file, outline] = [path.join(work, "part.png"), path.join(work, "mask.png")];
      const mask = maskOf(part, [face], 0, run.size, "face");
      writeFileSync(file, await cut(picture, part, pass.size), { mode: 0o600 });
      writeFileSync(outline, await maskFile(mask, part, pass.size), { mode: 0o600 });
      const painted = await paint({ ...pass, from: { file, mask: outline, change: FACE_CHANGE } }, first, length, "her face");
      if (!Buffer.isBuffer(painted)) return painted && finished(made);
      return finished(await putBack(picture, painted, part, mask));
    } catch (error) {
      if (active.stopped) return null;
      console.error("[azulejo] the pass over a face failed, so the picture stays as it was:", error instanceof Error ? error.message : "unknown error");
      return finished(made);
    }
  }

  /** The scene first, and then each person in a pass of her own that only sees her part of the picture. */
  private async several(run: Run, active: Active, work: string, used: LoraReport): Promise<CheckResult | null> {
    const [scene, ...others] = run.passes;
    const people = others.filter(({ person }) => person!.what === "face").length;
    // All steps of all passes as one count, so that the time that is left can be told.
    const length = (pass: Pass) => (pass.person ? Math.max(1, Math.floor(pass.steps * CHANGE[pass.person.what])) : pass.steps);
    let total = run.passes.reduce((sum, pass) => sum + length(pass), 0);
    let before = 0;
    let backend: string | null = null;
    const paint = async (pass: Pass, about: string): Promise<Buffer | CheckResult | null> => {
      const said = await this.once(run, active, work, pass, used, (step, steps) => `Step ${Math.min(total, before + Math.round((step / steps) * length(pass)))} of ${total}: ${about}.`);
      if (active.stopped) return null;
      backend ??= said.backend;
      const problem = this.skipped(pass.loras, said.code, used);
      if (problem) return problem;
      const result = conclude(path.join(work, "output.png"), pass.size, said.log, said.code, said.signal, async () => run.provenance);
      return result.state === "completed" ? result.load() : result;
    };

    const finished = (bytes: Buffer, faces?: FaceCheck): CheckResult => ({ state: "completed", load: async () => bytes, identify: () => this.identify(run, backend, used), ...(faces && { faces }) });

    // Each try differs from the one before. The first is free, as the words say it. If it shows the wrong number of people, the next ones start from a drawn layout with the right one.
    let best: { picture: Buffer; all: Box[]; spots: number[]; off: number } | null = null;
    for (let at = 0; at < run.tries && best?.off !== 0; at++) {
      const pass: Pass = { ...scene, seed: (scene.seed + at * 1009) % 4294967296 };
      if (at > 0) {
        const file = path.join(work, "layout.png");
        writeFileSync(file, await layout(people, run.size, best?.all, best?.picture), { mode: 0o600 });
        pass.from = { file, mask: null, change: LAYOUT_CHANGE[Math.min(at, LAYOUT_CHANGE.length) - 1] };
        pass.negative = [scene.negative ?? run.negative, "extra people, crowd, people in the background, bystanders"].filter(Boolean).join(", ");
        before += scene.steps;
        total += scene.steps;
      }
      const made = await paint(pass, at === 0 ? "the scene" : `the scene again from a layout, because it showed ${best!.all.length} instead of ${people} people`);
      if (!Buffer.isBuffer(made)) {
        // What is there already is worth more than an error, unless the user stopped it.
        if (made && best) break;
        return made;
      }
      const file = path.join(work, "scene.png");
      writeFileSync(file, made, { mode: 0o600 });
      const found = await this.faces(file, people > 1 ? people : undefined).catch(() => null);
      if (active.stopped) return null;
      // One woman alone may look away. Then the picture is good as it is.
      if (people === 1 && (!found || !inOrder(found, 1))) return finished(made);
      const { all, spots } = shown(found ?? expected(people, run.size), people);
      const off = Math.abs(all.length - people);
      if (!best || off < best.off) best = { picture: made, all, spots, off };
    }
    if (!best) return null;
    before += scene.steps;
    let { picture } = best;
    // With too many people, who was asked for is painted over the largest ones. With too few, the last ones have no place.
    const { all: faces, spots } = best;
    const names = others.filter(({ person }) => person!.what === "face").map(({ person }) => person!.name);
    const check: FaceCheck | undefined = best.off === 0 ? undefined : { wanted: people, found: faces.length, missing: names.slice(spots.length) };
    if (spots.length === 0) return finished(picture, check);
    total = before + others.filter(({ person }) => person!.at < spots.length).reduce((sum, pass) => sum + length(pass), 0);
    /** A scene that isn't right anyway is still worth more to the user than an error. */
    const broken = (result: CheckResult | null) => (result && check ? finished(best.picture, { ...check, unfinished: result.state === "failed" ? result.message : "The engine stopped." }) : result);

    for (const planned of others) {
      const { name, what } = planned.person!;
      if (planned.person!.at >= spots.length) continue;
      const at = spots[planned.person!.at];
      const pass = what === "body" && isClose(faces[at], run.size) ? { ...planned, size: planned.wide! } : planned;
      if (what === "join") {
        const file = path.join(work, "part.png");
        writeFileSync(file, picture, { mode: 0o600 });
        const joined = await paint({ ...pass, from: { file, mask: null, change: JOIN_CHANGE } }, "joining them with the scene");
        if (!Buffer.isBuffer(joined)) return broken(joined);
        picture = joined;
        before += length(pass);
        continue;
      }
      const part = (what === "face" ? headOf : bodyOf)(faces, at, run.size, pass.size);
      const file = path.join(work, "part.png");
      writeFileSync(file, await cut(picture, part, pass.size), { mode: 0o600 });
      const mask = maskOf(part, faces, at, run.size, what);
      const outline = path.join(work, "mask.png");
      writeFileSync(outline, await maskFile(mask, part, pass.size), { mode: 0o600 });
      let painted = await paint({ ...pass, from: { file, mask: outline, change: what === "body" ? bodyChange(faces[at], run.size) : CHANGE[what] } }, what === "face" ? `${name}'s face` : name);
      if (!Buffer.isBuffer(painted)) return broken(painted);
      if (what === "body") {
        // With much change she can become larger than the others, or move. Then she is painted once more, closer to the scene.
        const off = async (bytes: Buffer) => {
          const look = path.join(work, "body.png");
          writeFileSync(look, bytes, { mode: 0o600 });
          const found = await this.faces(look, 1).catch(() => null);
          return found ? misplaced(found, faces[at], part, pass.size) : 0; // without a face finder nobody can tell
        };
        const first = await off(painted);
        if (active.stopped) return null;
        if (first > 1) {
          before += length(pass);
          total += length(pass);
          const again = await paint({ ...pass, seed: (pass.seed + 1009) % 4294967296, from: { file, mask: outline, change: GENTLE_CHANGE } }, `${name} again, because she lost her place`);
          if (again === null) return null;
          if (Buffer.isBuffer(again) && (await off(again)) < first) painted = again;
          if (active.stopped) return null;
        }
      }
      picture = await putBack(picture, painted, part, mask);
      if (active.stopped) return null;
      before += length(pass);
    }
    return finished(picture, check);
  }

  /** Makes one pass in the way that suits the memory, and in a more careful way when that didn't work. */
  private async once(run: Run, active: Active, work: string, pass: Pass, used: LoraReport, say: (step: number, steps: number) => string): Promise<Said> {
    // Canceled while something was prepared for it: no model has to be loaded anymore.
    if (active.stopped) return { code: null, signal: null, log: "", backend: null };
    if (run.room === "plenty" && run.server) {
      const said = await this.withLoaded(run, run.server, active, work, pass, used, say);
      if (said || active.stopped) return said ?? { code: null, signal: null, log: "", backend: null };
      await this.resident.stop();
      run.room = "enough";
    }
    const said = await this.alone(run, active, work, pass, used, say);
    if (active.stopped || said.code === 0 || run.room === "little" || this.mac || !run.needs || !OUT_OF_MEMORY.test(said.log)) return said;
    console.error("[azulejo] the graphics memory ran out, so the same picture is made again in a way that needs less");
    run.room = "little";
    run.result = { state: "processing", message: "The graphics memory ran out. Trying again in a slower way that needs less." };
    return this.alone(run, active, work, pass, used, say);
  }

  /** One pass by the server that keeps its model. Null when sd-cli has to do it. */
  private async withLoaded(run: Run, server: NonNullable<Run["server"]>, active: Active, work: string, pass: Pass, used: LoraReport, say: (step: number, steps: number) => string): Promise<Said | null> {
    const output = path.join(work, "output.png");
    rmSync(output, { force: true });
    mkdirSync(work, { recursive: true, mode: 0o700 });
    const heard = this.reader(run, say, this.toldBy);
    try {
      if (this.resident.key !== server.key) this.toldBy = new LoraReport();
      heard.used = this.toldBy;
      const opened = this.resident.open(server.key, server.args, heard.read);
      active.child = this.resident.child;
      if (!(await opened) || active.stopped) return null;
      active.child = this.resident.child;
      const files = new Map(pass.loras.map(({ sha256, file }) => [sha256, file]));
      const { bytes } = await this.resident.paint(await server.body(pass));
      if (!bytes || active.stopped) return null;
      // It mentions a LoRA only when it reads it, and its words can arrive after the picture.
      const known = () => [...files].map(([sha256, file]) => [file, [...this.toldBy.applied].find(([name]) => name.includes(sha256))?.[1]] as const);
      for (let at = 0; at < 20 && known().some(([, tensors]) => !tensors); at++) await new Promise((resolve) => setTimeout(resolve, 50));
      if (this.toldBy.details.length > 0 || known().some(([, tensors]) => !tensors)) return null;
      for (const [file, tensors] of known()) used.applied.set(file, tensors!);
      writeFileSync(output, bytes, { mode: 0o600 });
      return { code: 0, signal: null, log: heard.log, backend: (this.backend = heard.backend ?? this.backend) };
    } catch (error) {
      if (!active.stopped) console.error("[azulejo] the loaded engine couldn't be used:", error instanceof Error ? error.message : "unknown error");
      return null;
    }
  }
  /** What the running server has said about its LoRAs, and which way of computing it chose. */
  private toldBy = new LoraReport();
  private backend: string | null = null;

  /** Follows what the engine says. */
  private reader(run: Run, say: (step: number, steps: number) => string, used: LoraReport) {
    let line = "";
    const heard = {
      log: "", backend: null as string | null, used,
      read: (chunk: Buffer) => {
        const text = chunk.toString();
        heard.log = (heard.log + text).slice(-MAX_LOG);
        const lines = (line + text).split(/[\r\n]+/);
        line = lines.pop()!.slice(-MAX_LOG);
        lines.forEach((each) => heard.used.read(each));
        heard.backend ??= /attention auto: (\w+) ->/.exec(heard.log)?.[1] ?? null; // what the engine says it is using
        // Sampling steps are measured in iterations; loading, which looks alike, in megabytes.
        const step = [...text.matchAll(/(\d+)\/(\d+) -\s+[\d.]+(?:it\/s|s\/it)/g)].at(-1);
        if (step && run.result.state === "processing") run.result = { state: "processing", message: say(Number(step[1]), Number(step[2])) };
      },
      end: () => {
        heard.used.read(line);
        line = "";
      },
    };
    return heard;
  }

  /** Starts sd-cli, and answers when it has ended. */
  private alone(run: Run, active: Active, work: string, pass: Pass, used: LoraReport, say: (step: number, steps: number) => string): Promise<Said> {
    // Canceled while something was prepared for it: nothing would ever stop an engine that starts now.
    if (active.stopped) return Promise.resolve({ code: null, signal: null, log: "", backend: null });
    const folder = path.join(work, "loras");
    rmSync(folder, { recursive: true, force: true });
    rmSync(path.join(work, "output.png"), { force: true });
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    pass.loras.forEach(({ file }, index) => symlinkSync(file, path.join(folder, `${alias(index)}.safetensors`)));
    const child = spawnBound("KILL", path.join(this.folder, "sd-cli"), [...(run.room === "little" ? SAVING : []), ...run.args(pass)], {
      cwd: work,
      env: environment(),
      stdio: ["ignore", "pipe", "pipe"],
    });
    active.child = child;
    watchRam(child, () => this.ram());

    const heard = this.reader(run, say, used);
    child.stdout!.on("data", heard.read);
    child.stderr!.on("data", heard.read);

    return new Promise((resolve) => {
      const finish = (code: number | null, signal: NodeJS.Signals | null) => {
        heard.end();
        resolve({ code, signal, log: heard.log, backend: heard.backend });
      };
      child.once("error", () => finish(null, null));
      child.once("close", finish); // after all of its output has arrived
      child.once("exit", (code, signal) => active.stopped && finish(code, signal));
    });
  }
}

async function grey(picture: Buffer): Promise<Buffer> {
  const { default: sharp } = await import("sharp");
  return sharp(picture).greyscale().toColourspace("srgb").png().toBuffer();
}

const isBuiltIn = ({ name }: Device) => /intel/i.test(name) && !/\barc\b/i.test(name);
const isDedicated = (device: Device) => device.id !== "CPU" && !isBuiltIn(device);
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
  return { state: "failed", ...explain(log, signal) };
}

function explain(log: string, signal: NodeJS.Signals | null): { problem: Problem; message: string } {
  if (signal === "SIGKILL" || OUT_OF_MEMORY.test(log)) {
    return { problem: "memory", message: signal === "SIGKILL" ? "There wasn't enough memory for this image: this computer's own memory (RAM) was almost full, so the engine was stopped. Close other programs, or choose a smaller model." : "There wasn't enough memory on the graphics card for this image, not even in the slower way that needs less. Close other programs that use the card, or choose a smaller model." };
  }
  if (/LoRA '.*' has no matching model weights/.test(log)) return { problem: "lora", message: "A LoRA doesn't fit this model. Remove it, or choose another model." };
  if (/cannot read model family|unknown format|unsupported model/i.test(log)) {
    return { problem: "model", message: "The engine can't use this model file. Choose a complete Stable Diffusion 1.x or SDXL checkpoint." };
  }
  if (/vulkan|device lost|ggml_metal/i.test(log.split(/[\r\n]+/).filter((line) => line.startsWith("[E]")).join("\n"))) {
    return { problem: "engine", message: "The graphics card stopped working on this image. Try again, or choose the processor in Settings." };
  }
  return { problem: "engine", message: "The local engine stopped with an error. Details are in the log." };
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
