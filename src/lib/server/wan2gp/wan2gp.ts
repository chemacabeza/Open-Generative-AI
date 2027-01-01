import { randomInt, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { CloudTool } from "../../cloud/tools";
import type { JobInput } from "../../jobs";
import { isWan2gp, type Wan2gpConfig, type Wan2gpView } from "../../wan2gp";
import { KnownError } from "../errors";
import { SubmitRejected, type CheckResult, type ImageProvider } from "../providers/types";
import type { Uploads } from "../uploads";
import { withWan2gpAvailability } from "./availability";
import { buildWan2gpSettings, WAN2GP_CATALOG, type Wan2gpModel } from "./catalog";
import { createMcpClient, normalizeMcpUrl, type McpClient } from "./mcp";
import { checkInstall, killTree, localModelStatus, resolveInstall, runGeneration, type Progress } from "./run";
import { Card } from "../card";

export class Wan2gpError extends KnownError {}

const EMPTY: Wan2gpConfig = { dir: "", python: "", url: "" };
const PREFIX = "wan2gp_";
const LOOK_MS = 1000;
/** How long a server elsewhere may take to stop a job, and how long this app waits for anything when it is closed. */
const STOP_MS = 10_000;
const AGAIN = "Open Generative AI was closed while this was being made. Generate it again.";

const toolOf = (model: Wan2gpModel): CloudTool => {
  const kind = model.type === "image" ? "image" : model.needsImage ? "animate" : "video";
  return {
    id: `${kind}/${model.id}`,
    kind,
    name: model.name.replace(" (Wan2GP)", ""),
    endpoint: model.modelType,
    provider: "Wan2GP",
    description: model.description,
    output: model.type,
    prompt: { shown: true, required: true },
    media: model.needsImage ? [{ key: "image", type: "image", label: "First frame", max: 1, required: true }] : [],
    fields: [
      { key: "aspect_ratio", type: "choice", label: "Shape", required: true, options: model.aspectRatios, default: model.aspectRatios[0] },
      ...(model.type === "video" ? [{ key: "video_length", type: "number" as const, label: "Frames", required: false, min: 1, max: 1000, step: 1, help: "Most models show 16 to 24 frames each second." }] : []),
      { key: "steps", type: "number", label: "Steps", required: false, min: 1, max: 150, step: 1 },
      { key: "seed", type: "number", label: "Seed", required: false, min: 0, max: 2147483647, step: 1 },
      { key: "negative_prompt", type: "text", label: "Avoid in the prompt", required: false },
      { key: "download", type: "switch", label: "Let Wan2GP download this model", required: false, help: "Its files aren’t there yet. They have several GB, sometimes tens of GB." },
    ],
  };
};
const TOOLS = new Map(WAN2GP_CATALOG.map((model) => [toolOf(model).id, model]));
export const wan2gpTool = (id: string): CloudTool | undefined => {
  const model = TOOLS.get(id);
  return model && toolOf(model);
};

interface Run {
  input: JobInput;
  model: Wan2gpModel;
  seed: number;
  config: Wan2gpConfig;
  result: CheckResult;
  stop: (() => void) | null;
}

interface Options {
  dataDir: string;
  uploads: Pick<Uploads, "find">;
  /** Whether something else uses the graphics card of this computer. */
  busy?: () => boolean;
  /** Called before it uses that card. */
  onStart?: () => Promise<void>;
  /** That card, where Fooocus uses it too. */
  card?: Pick<Card, "take" | "leave"> | null;
  /** Called when it is done with that card. */
  onIdle?: () => void;
  connect?: (url: string) => McpClient;
  /** Why no model may run at all, or null. */
  off?: string | null;
}

/**
 * Makes videos with Wan2GP, which the user installs separately. It either starts the program in its folder,
 * or asks its server. One at a time, and never while something else needs the same graphics card.
 */
export class Wan2gp implements ImageProvider {
  private readonly runs = new Map<string, Run>();
  private readonly queue: string[] = [];
  private active: { id: string; local: boolean } | null = null;
  private closed = false;
  /** It was closed, and waited long enough. */
  private over = false;
  private ending: Promise<unknown> = Promise.resolve();
  private readonly file: string;
  private readonly work: string;

  constructor(private readonly options: Options) {
    this.file = path.join(options.dataDir, "wan2gp.json");
    this.work = path.join(options.dataDir, ".wan2gp");
    rmSync(this.work, { recursive: true, force: true }); // left by a crash
  }

  static owns(input: Pick<JobInput, "cloud">) {
    return isWan2gp(input.cloud?.tool);
  }
  static made(providerJobId: string) {
    return providerJobId.startsWith(PREFIX);
  }

  /** Whether it uses the graphics card of this computer now. */
  get working() {
    return this.active?.local === true;
  }

  config(): Wan2gpConfig {
    try {
      const { dir, python, url } = JSON.parse(readFileSync(this.file, "utf8")) as Wan2gpConfig;
      return { dir: String(dir ?? ""), python: String(python ?? ""), url: String(url ?? "") };
    } catch {
      return EMPTY;
    }
  }

  /** Saves where Wan2GP is. Starts nothing. */
  configure(value: unknown) {
    const { dir = "", python = "", url = "" } = (typeof value === "object" && value ? value : {}) as Record<string, unknown>;
    if ([dir, python, url].some((each) => typeof each !== "string" || each.length > 1000)) throw new Wan2gpError("Give the folder or the address of Wan2GP.");
    const next = { dir: (dir as string).trim(), python: (python as string).trim(), url: (url as string).trim().replace(/\/+$/, "") };
    for (const each of [next.dir, next.python]) if (each && !path.isAbsolute(each)) throw new Wan2gpError("Give the full path, starting with /.");
    if (next.url) checkAddress(next.url);
    if (next.dir) {
      const found = checkInstall(resolveInstall(next));
      if (!found.ok) throw new Wan2gpError(found.error!);
    }
    writeFileSync(`${this.file}.new`, JSON.stringify(next, null, 2), { mode: 0o600 });
    renameSync(`${this.file}.new`, this.file);
  }

  async view(): Promise<Wan2gpView> {
    const config = this.config();
    const engine = await this.look(config);
    const tools = WAN2GP_CATALOG.flatMap((model) => {
      const about = withWan2gpAvailability(model, engine);
      if (engine.ok && !about.ready) return []; // this Wan2GP doesn't know the model
      const tool = toolOf(model);
      return [about.availabilityNote ? tool : { ...tool, fields: tool.fields.filter(({ key }) => key !== "download") }];
    });
    return { config, mode: engine.mode, problem: this.options.off ?? engine.error ?? null, tools };
  }

  private connect(url: string) {
    return (this.options.connect ?? createMcpClient)(url);
  }

  private async look(config: Wan2gpConfig): Promise<{ ok: boolean; error?: string; mode: "local" | "remote" | null; modelStatus?: Map<string, string> }> {
    const types = WAN2GP_CATALOG.map(({ modelType }) => modelType);
    if (config.dir) {
      const install = resolveInstall(config)!;
      const found = checkInstall(install);
      return found.ok ? { ok: true, mode: "local", modelStatus: localModelStatus(install, types) } : { ok: false, mode: "local", error: found.error };
    }
    if (!config.url) return { ok: false, mode: null, error: "Wan2GP isn’t set up yet." };
    try {
      const client = this.connect(config.url);
      await within(client.probe());
      const modelStatus = new Map<string, string>();
      for (const type of types) await within(client.modelAvailability(type)).then((status) => modelStatus.set(type, status), () => undefined);
      return { ok: true, mode: "remote", modelStatus };
    } catch {
      return { ok: false, mode: "remote", error: await explain(config.url) };
    }
  }

  async submit(_requestId: string, input: JobInput) {
    const model = TOOLS.get(input.cloud?.tool ?? "");
    if (!model) throw new SubmitRejected("That model isn't one of Wan2GP's.");
    if (this.options.off) throw new SubmitRejected(this.options.off);
    const config = this.config();
    const engine = await this.look(config);
    if (!engine.ok) throw new SubmitRejected(engine.error!);
    const about = withWan2gpAvailability(model, engine);
    if (!about.ready) throw new SubmitRejected(about.unavailableReason!);
    if (about.availabilityNote && input.cloud!.values.download !== true) throw new SubmitRejected("Wan2GP doesn’t have this model’s files yet, so nothing was started. Allow the download first, or choose another model.");
    const id = `${PREFIX}${randomUUID()}`;
    const seed = typeof input.cloud!.values.seed === "number" ? input.cloud!.values.seed : randomInt(2147483647);
    this.runs.set(id, { input, model, seed, config, result: { state: "queued" }, stop: null });
    this.queue.push(id);
    this.next();
    return { providerJobId: id, device: engine.mode === "local" ? "Wan2GP" : "a Wan2GP server" };
  }

  async check(id: string): Promise<CheckResult> {
    return this.runs.get(id)?.result ?? { state: "failed", message: AGAIN };
  }

  cancel(id: string) {
    const run = this.runs.get(id);
    this.runs.delete(id);
    const at = this.queue.indexOf(id);
    if (at >= 0) this.queue.splice(at, 1);
    if (this.active?.id === id && !run?.stop) this.options.card?.leave("video"); // it waits for Fooocus, and nothing runs yet
    run?.stop?.();
  }

  release(id: string) {
    this.runs.delete(id);
    rmSync(path.join(this.work, id), { recursive: true, force: true });
  }

  /** Resolves when the program that used the graphics card is gone. */
  async close() {
    this.closed = true;
    this.queue.length = 0;
    const { active } = this;
    if (active && this.runs.has(active.id) && !this.runs.get(active.id)!.stop) this.options.card?.leave("video"); // it waits for Fooocus
    for (const run of this.runs.values()) run.stop?.();
    await within(this.ending, STOP_MS).catch(() => undefined);
    this.over = true;
  }

  private next() {
    if (this.closed || this.active || this.queue.length === 0) return;
    const id = this.queue[0];
    const run = this.runs.get(id)!;
    const local = run.config.dir !== "" || isHere(run.config.url);
    if (local && this.options.busy?.()) {
      run.result = { state: "queued", message: "Waiting until the graphics card is free." };
      setTimeout(() => this.next(), LOOK_MS).unref();
      return;
    }
    this.queue.shift();
    this.active = { id, local };
    run.result = { state: "processing", message: "Starting Wan2GP." };
    this.ending = (local ? this.prepare(id, run) : Promise.resolve())
      .then(() => this.make(id, run, run.config.dir !== ""))
      .then((file) => (run.result = { state: "completed", load: () => readFile(file) }))
      .catch((error: unknown) => {
        const [first, ...log] = (error instanceof Error ? error.message : "Wan2GP failed.").split("\n");
        if (this.runs.has(id) && log.length > 0) console.error("[azulejo] Wan2GP failed:", log.filter(Boolean).slice(-8).join("\n"));
        run.result = { state: "failed", message: first };
      })
      .finally(() => {
        this.active = null;
        if (run.result.state === "failed" || !this.runs.has(id)) rmSync(path.join(this.work, id), { recursive: true, force: true });
        if (local) {
          this.options.card?.leave("video");
          this.options.onIdle?.();
        }
        this.next();
      });
  }

  private async prepare(id: string, run: Run) {
    const { card, onStart } = this.options;
    if (card && !(await Card.wait(card, "video", (message) => (run.result = { state: "queued", message }), () => this.closed || !this.runs.has(id)))) throw new Error(AGAIN);
    run.result = { state: "processing", message: "Starting Wan2GP." };
    await onStart?.();
    if (this.closed || !this.runs.has(id)) throw new Error(AGAIN); // it was canceled in the meantime
  }

  private async make(id: string, run: Run, local: boolean): Promise<string> {
    const { input, model, config } = run;
    const folder = path.join(this.work, id);
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const [chosen] = input.cloud!.files.image ?? [];
    const picture = chosen ? this.options.uploads.find(chosen) : null;
    if (chosen && !picture) throw new Error("The first frame isn’t here anymore. Choose it again.");
    const settings = (imageStart?: string) => buildWan2gpSettings(model, { ...input.cloud!.values, prompt: input.prompt, seed: run.seed }, { imageStart });
    const onProgress = (event: Progress) => (run.result = { state: "processing", message: say(event) });

    if (local) {
      const { child, done } = runGeneration({ install: resolveInstall(config)!, settings: settings(picture?.path), runDir: folder, onProgress });
      run.stop = () => killTree(child);
      return done;
    }
    const client = this.connect(config.url);
    const abort = new AbortController();
    const { signal } = abort;
    let job: string | null = null;
    run.stop = () => abort.abort();
    let bytes;
    try {
      const start = picture ? await client.uploadImage({ name: `start.${picture.ext}`, bytes: await readFile(picture.path), mime: picture.mime }, { signal }) : undefined;
      const { media_id } = await client.generate(settings(start), { onProgress, onJobId: (said) => (job = said), signal });
      ({ bytes } = await client.download(media_id, { signal }));
    } catch (error) {
      // A server on this computer uses the graphics card until the job has really ended.
      const until = isHere(config.url) ? Infinity : Date.now() + STOP_MS;
      if (job) await client.cancel(job, { over: () => this.over || Date.now() > until }).catch(() => undefined);
      throw error;
    }
    const file = path.join(folder, "result");
    writeFileSync(file, bytes);
    return file;
  }
}

/** Sends each local job to the engine that it is for. */
export function localProviders(engine: ImageProvider | null, wan2gp: Wan2gp): ImageProvider {
  const of = (id: string) => (Wan2gp.made(id) ? wan2gp : engine);
  return {
    submit: async (id, input) => {
      const chosen = Wan2gp.owns(input) ? wan2gp : engine;
      if (!chosen) throw new SubmitRejected("Local AI isn't available in this version.");
      return chosen.submit(id, input);
    },
    check: async (id) => of(id)?.check(id) ?? { state: "failed", message: "Local AI isn't available in this version." },
    cancel: (id) => of(id)?.cancel?.(id),
    release: (id) => of(id)?.release?.(id),
  };
}

const LABEL: Record<string, string> = { loading: "Loading the model.", encoding: "Reading the prompt.", decoding: "Finishing the frames.", saving: "Saving the file." };
function say({ status, step, totalSteps, downloadedBytes, message }: Progress) {
  if (status === "downloading") return `Wan2GP is downloading the model: ${((downloadedBytes ?? 0) / 1e9).toFixed(1)} GB so far.`;
  if (status === "generating" && step !== undefined && totalSteps) return `Step ${step} of ${totalSteps}.`;
  return LABEL[status] ?? message ?? "Wan2GP is working.";
}

const within = <T>(work: Promise<T>, ms = 8000) => Promise.race([work, new Promise<never>((_, reject) => setTimeout(() => reject(new Error("no answer")), ms).unref())]);

/** Prompts and pictures go there, so over the internet only encrypted. */
function checkAddress(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Wan2gpError("That address isn’t valid. It looks like http://127.0.0.1:7867/mcp");
  }
  const near = /^(localhost|\[::1\]|host\.docker\.internal|[^.]+|.+\.(local|lan|home\.arpa)|127(\.\d+){3}|10\..+|192\.168\..+|172\.(1[6-9]|2\d|3[01])\..+|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\..+)$/.test(url.hostname);
  if (url.username || url.password) throw new Wan2gpError("Leave the name and password out of the address.");
  if (url.protocol !== "https:" && !(url.protocol === "http:" && near)) throw new Wan2gpError("An address outside your own network has to start with https://, because your prompts and pictures are sent there.");
}

/** A server on this computer uses the same graphics card. In a container, this computer has another name. */
const isHere = (url: string) => url !== "" && /^(localhost|\[::1\]|127(\.\d+){3}|0\.0\.0\.0|host\.docker\.internal)$/.test(new URL(url).hostname);

/** The most common mistake is the address of Wan2GP's own page. */
async function explain(url: string) {
  const page = await fetch(`${url.replace(/\/mcp$/, "")}/config`, { signal: AbortSignal.timeout(4000), redirect: "error" }).then((answer) => (answer.ok ? (answer.json() as Promise<{ mode?: string }>) : null)).catch(() => null);
  if (page?.mode === "blocks") return "That is the address of Wan2GP’s own page, which other programs can’t use. Start Wan2GP with: python wgp.py --mcp --mcp-api-version 1 --mcp-transport streamable-http --mcp-port 7867";
  return `Wan2GP didn’t answer at ${normalizeMcpUrl(url)}.`;
}

