import { randomUUID } from "node:crypto";
import { closeSync, existsSync, linkSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statfsSync, statSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import path from "node:path";
import { AT_ONCE, type DownloadStatus, type DownloadView } from "../../models";
import { ModelError } from "../local/checkpoint";
import { nearest, onRoot } from "../local/drives";
import { key, type FileHashes } from "../local/hashes";
import type { WorkerHooks } from "./sdxl";
import { HubError, type RequestOptions } from "./remote";

/** Left free on the drive, for images and everything else. */
export const SPARE = 1_000_000_000;
const STALL_MS = 60_000;
const CHECK_SPACE_EVERY = 256 * 1024 * 1024;
/** Waits after temporary problems. A try that made progress starts over from the first. */
const RETRY_MS = [5_000, 15_000, 60_000, 180_000];

/** One exact file, as the user saw and approved it. */
export interface Wanted {
  kind: "model" | "lora";
  title: string;
  repo: string;
  revision: string;
  file: string;
  size: number;
  sha256: string;
  /** Set for files from Civitai. */
  civitai?: { modelId: number; versionId: number; fileId: number };
  /** The exact place, if it isn't the usual one for its repository. */
  target?: string;
  /** A verified file on this computer to copy, instead of downloading it. It is only read. */
  from?: string;
}

export interface Saved extends Wanted {
  id: string;
  /** The chosen folder. The file goes into a folder of its own inside it. */
  folder: string;
  target: string;
  /** Whether the folder was on the system's own disk. If that changes, its drive isn't connected. */
  root?: boolean;
  status: DownloadStatus;
  message: string | null;
  model: string | null;
  /** Approved together with others. These continue by themselves after a restart. */
  batch?: string;
  /** The unfinished file's name, if the bundled worker chooses it. */
  part?: string;
}

interface Active {
  controller: AbortController;
  done: Promise<void>;
  speed: number;
  /** What the bundled worker reports. Otherwise the unfinished file's size says it. */
  received?: number;
}

export interface Handlers {
  /** Transfers some files in its own process. Everything else about them is the same. */
  worker?: { part: string; supports: (wanted: Wanted) => boolean; install: (entry: Wanted & { folder: string }, hooks: WorkerHooks) => Promise<string> };
  open: (wanted: Wanted, options: RequestOptions) => Promise<Response>;
  /** Checks a complete, verified file before it gets its real name. */
  inspect: (wanted: Wanted, file: string) => void;
  /** Registers it, and answers with the ID to use it by. */
  finish: (wanted: Wanted, target: string) => string | Promise<string>;
  free?: (folder: string) => number;
  /** How many run together. */
  atOnce?: () => number;
  retryMs?: readonly number[];
}

/** Where a file will be saved. The repository's name keeps equal file names apart. */
export const targetFor = (folder: string, repo: string, file: string) => path.join(folder, repo.replace("/", "--"), path.basename(file).replace(/[^\w .()+-]/g, "_").replace(/^\.+/, "_"));

export function freeSpace(folder: string) {
  const { bavail, bsize } = statfsSync(nearest(folder));
  return bavail * bsize;
}

const unavailable = (folder: string) => new ModelError(`The folder ${folder} isn't available. Connect its drive, then try again.`);

const connected = ({ folder, root }: Pick<Saved, "folder" | "root">) => existsSync(folder) && (root !== false || !onRoot(folder));

/** Gives a finished file its real name in one step, and never replaces another file. */
export function publish(part: string, target: string) {
  const taken = () => new ModelError(`There is already a file at ${target}. It wasn't changed. Move it, then retry.`);
  try {
    linkSync(part, target);
    rmSync(part);
    return;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") throw taken();
  }
  // Some drives have no hard links. There, an empty file reserves the name first.
  try {
    closeSync(openSync(target, "wx", 0o600));
  } catch (error) {
    throw (error as NodeJS.ErrnoException).code === "EEXIST" ? taken() : error;
  }
  try {
    renameSync(part, target);
  } catch (error) {
    rmSync(target, { force: true });
    throw error;
  }
}

/**
 * Downloads exact versions of files, a few at a time, into hidden partial files next
 * to their destinations. The first LoRA of a batch goes alone, to prove that the
 * service, the key and the folder work before the others start. A file only gets its real name, and only becomes usable,
 * after its size, published SHA-256 and structure are right.
 */
export class Downloads {
  private readonly file: string;
  private saved: Saved[];
  private readonly active = new Map<string, Active>();
  private readonly waits = new Map<string, { tries: number; timer: ReturnType<typeof setTimeout> | null; until: number }>();
  private closed = false;
  private measured: number | null = null;
  private readonly free: (folder: string) => number;

  constructor(
    folder: string,
    private readonly hashes: FileHashes,
    private readonly handlers: Handlers,
  ) {
    this.free = handlers.free ?? freeSpace;
    this.file = path.join(folder, "downloads.json");
    this.saved = read(this.file).map((each) => {
      if (each.status !== "downloading" && each.status !== "verifying" && each.status !== "queued") return each;
      return each.batch ? { ...each, status: "queued", message: null } : { ...each, status: "paused", message: "Open Generative AI closed during this download. Resume to continue where it stopped." };
    });
  }

  /** Bytes per second of all together, when it was last above zero. */
  get speed() {
    const now = [...this.active.values()].reduce((sum, { speed }) => sum + speed, 0);
    if (now > 0) this.measured = now;
    return this.measured;
  }

  /** Continues approved batches that the last session didn't finish, or starts more after the limit changed. */
  begin() {
    this.next();
  }

  view(): DownloadView[] {
    return this.saved.map(({ id, kind, title, repo, revision, file, target, size, status, message, model, sha256, from, part }) => ({
      id, kind, title, repo, revision, file, target, size, status, model, sha256, from: from ?? null,
      message: message ?? (status === "queued" && this.held(id) ? "Starts when the first file has been downloaded and checked." : null),
      received: status === "done" ? size : (this.active.get(id)?.received ?? partSize({ id, target, part })),
      speed: status === "downloading" ? (this.active.get(id)?.speed ?? 0) : 0,
    }));
  }

  /** Approved files that aren't finished, whatever their state. */
  unfinished(): readonly Saved[] {
    return this.saved.filter(({ status }) => status !== "done");
  }

  /** Bytes that unfinished downloads still need on the same drive. */
  promised(folder: string, except?: string) {
    const drive = statSync(nearest(folder)).dev;
    return this.saved
      .filter((each) => each.id !== except && (each.status === "queued" || each.status === "downloading" || each.status === "paused") && existsSync(each.folder) && statSync(each.folder).dev === drive)
      .reduce((sum, each) => sum + each.size - partSize(each), 0);
  }

  /** What a file needs on its drive, and why it can't be downloaded, if so. */
  space(folder: string, size: number, except?: string) {
    const free = this.free(folder);
    const needed = size + SPARE + this.promised(folder, except);
    return { needed, free, problem: free < needed ? `There isn't enough space in ${folder}. This needs ${gigabytes(needed)}, including ${gigabytes(SPARE)} kept free, and ${gigabytes(free)} is available. Choose a folder on another drive.` : null };
  }

  /** Starts files that the user approved, all or none. Ones that are already in the list are left alone. */
  start(wanted: readonly Wanted[], folder: string, batch?: string) {
    const added: Saved[] = [];
    for (const each of wanted) {
      const target = each.target ?? targetFor(folder, each.repo, each.file);
      const same = [...this.unfinished(), ...added].some((other) => other.sha256 === each.sha256 || other.target === target);
      if (same) {
        if (batch) continue;
        throw new ModelError("This file is already in your downloads.");
      }
      if (existsSync(target)) throw new ModelError(`There is already a file at ${target}. Scan for models to use it.`);
      added.push({ ...each, id: randomUUID(), folder, root: onRoot(folder), target, status: "queued", message: null, model: null, ...(this.handlers.worker?.supports(each) && { part: this.handlers.worker.part }), ...(batch && { batch }) });
    }
    if (added.length === 0) return;
    const { problem } = this.space(folder, added.reduce((sum, { size }) => sum + size, 0));
    if (problem) throw new ModelError(problem);
    const targets = new Set(added.map(({ target }) => target));
    this.change([...this.saved.filter(({ target }) => !targets.has(target)), ...added]);
    this.next();
  }

  /** Continues a paused or failed download. */
  resume(id: string) {
    const entry = this.find(id);
    if (entry.status !== "paused" && entry.status !== "failed") return;
    if (!connected(entry)) throw unavailable(entry.folder);
    const { problem } = this.space(entry.folder, entry.size - partSize(entry), id);
    if (problem) throw new ModelError(problem);
    this.forget(id);
    this.update(id, { status: "queued", message: null });
    this.next();
  }

  async pause(id: string) {
    const entry = this.find(id);
    if (entry.status !== "queued" && entry.status !== "downloading") return;
    this.update(id, { status: "paused", message: null });
    await this.stop(id);
  }

  /** Stops it and deletes what was downloaded so far. A finished one only leaves the list. */
  async cancel(id: string) {
    const entry = this.find(id);
    this.change(this.saved.filter((each) => each !== entry));
    await this.stop(id);
    rmSync(partOf(entry), { force: true });
  }

  /** The same for every unfinished one. */
  async all(action: "pause" | "resume" | "cancel") {
    // Waiting ones first, so that stopping one doesn't start the next.
    const order = [...this.unfinished()].sort((a, b) => Number(this.active.has(a.id)) - Number(this.active.has(b.id)));
    for (const { id } of order) await this[action](id);
  }

  /** Keeps partial files, so that the next session can resume. */
  async close() {
    this.closed = true;
    for (const id of [...this.waits.keys()]) this.forget(id);
    const active = [...this.active.values()];
    for (const { controller } of active) controller.abort();
    await Promise.all(active.map(({ done }) => done));
  }

  private async stop(id: string) {
    this.forget(id);
    const active = this.active.get(id);
    active?.controller.abort();
    await active?.done;
  }

  private forget(id: string) {
    const wait = this.waits.get(id);
    if (wait?.timer) clearTimeout(wait.timer);
    this.waits.delete(id);
  }

  private next() {
    if (this.closed) return;
    for (const entry of this.saved.filter(({ id, status }) => status === "queued" && !this.active.has(id) && !((this.waits.get(id)?.until ?? 0) > Date.now()))) {
      if (this.active.size >= (this.handlers.atOnce?.() ?? AT_ONCE.usual)) return;
      if (!this.held(entry.id)) this.launch(entry);
    }
  }

  /** The files of the same creator that need the same key. Models come from separate repositories, so one never holds up another. */
  private others({ id, batch, kind }: Saved) {
    return batch && kind === "lora" ? this.saved.filter((each) => each.batch === batch && each.id !== id) : [];
  }

  /** Whether another file of its batch is being tried first. */
  private held(id: string) {
    const others = this.others(this.find(id));
    return !others.some(({ status }) => status === "done") && others.some((each) => this.active.has(each.id) || this.waits.has(each.id));
  }

  private launch(entry: Saved) {
    const controller = new AbortController();
    const before = partSize(entry);
    this.update(entry.id, { status: "downloading", message: null });
    const active: Active = { controller, speed: 0, done: Promise.resolve() };
    this.active.set(entry.id, active);
    active.done = this.run(entry, controller.signal, active)
      .then(
        (model) => {
          this.forget(entry.id);
          this.update(entry.id, { status: "done", message: null, model });
        },
        (error: unknown) => {
          // A pause or cancel has already said what happens next.
          if (!controller.signal.aborted) this.failed(entry, error, partSize(entry) > before);
        },
      )
      .finally(() => {
        this.active.delete(entry.id);
        this.next();
      });
  }

  /** Temporary problems are tried again by themselves, later each time. */
  private failed(entry: Saved, error: unknown, progressed: boolean) {
    const { message, temporary, waitMs } = explain(error);
    const tries = progressed ? 0 : (this.waits.get(entry.id)?.tries ?? 0);
    const delay = (this.handlers.retryMs ?? RETRY_MS)[tries];
    if (!temporary || delay === undefined) {
      this.forget(entry.id);
      this.update(entry.id, { status: "failed", message });
      if (!onlyThisFile(error)) this.hold(entry);
      return;
    }
    const wait = Math.max(delay, waitMs);
    const timer = setTimeout(() => {
      const known = this.waits.get(entry.id);
      if (known) known.until = 0;
      this.next();
    }, wait);
    timer.unref();
    this.waits.set(entry.id, { tries: tries + 1, timer, until: Date.now() + wait + 1000 });
    this.update(entry.id, { status: "queued", message: `${message} Trying again in ${Math.max(1, Math.round(wait / 1000))} seconds.` });
  }

  /** When nothing in a batch has worked yet, the others would fail the same way. */
  private hold(entry: Saved) {
    const others = this.others(entry);
    if (others.some(({ status }) => status === "done")) return;
    const waiting = new Set(others.filter(({ status }) => status === "queued").map(({ id }) => id));
    if (waiting.size === 0) return;
    const message = `Not started, because ${entry.title} couldn't be downloaded. Solve that first, then resume.`;
    const next = this.saved.map((each) => (waiting.has(each.id) ? { ...each, status: "paused" as const, message } : each));
    // Last in line, so that resuming tries another file first.
    this.change([...next.filter(({ id }) => id !== entry.id), ...next.filter(({ id }) => id === entry.id)]);
  }

  /** Makes sure that the file ends up where it was approved. */
  private prepare(entry: Saved) {
    const folder = path.dirname(entry.target);
    // Without its drive, the same path would fill another one.
    if (!connected(entry)) throw unavailable(entry.folder);
    mkdirSync(folder, { recursive: true });
    // A link planted in the folder must not send the file somewhere else.
    if (realpathSync(folder) !== path.join(realpathSync(entry.folder), path.relative(entry.folder, folder))) throw new ModelError("The download folder contains a link to another place, so nothing was saved.");
    return folder;
  }

  /** Leaves the transfer to the bundled worker. It checks the SHA-256, and Studio the structure, before the file gets its name. */
  private work(entry: Saved, signal: AbortSignal, active: Active) {
    let phase = "";
    let since = { at: 0, received: 0 };
    let checked: string | null = null;
    return this.handlers.worker!.install({ ...entry, folder: this.prepare(entry) }, {
      signal,
      onProgress: (now, bytes) => {
        if (now !== phase) {
          phase = now;
          active.speed = 0;
          since = { at: Date.now(), received: bytes };
          this.update(entry.id, { status: now === "checking" ? "verifying" : "downloading" });
        }
        if (now === "checking") return;
        active.received = bytes;
        const elapsed = Date.now() - since.at;
        if (elapsed < 1000) return;
        active.speed = ((bytes - since.received) / elapsed) * 1000;
        since = { at: Date.now(), received: bytes };
      },
      validate: (file) => {
        this.handlers.inspect(entry, file);
        checked = key(file);
      },
      register: async (file) => {
        if (key(file) !== checked) throw new ModelError("The file changed after it was checked.");
        this.hashes.remember(file, entry.sha256);
        // The worker may have found the same model there under another name.
        if (file !== entry.target) this.update(entry.id, { target: file });
        return this.handlers.finish(entry, file);
      },
    });
  }

  private async run(entry: Saved, signal: AbortSignal, active: Active): Promise<string> {
    if (this.handlers.worker?.supports(entry)) return this.work(entry, signal, active);
    const part = partOf(entry);
    this.prepare(entry);
    if (partSize(entry) > entry.size) rmSync(part);
    if (partSize(entry) < entry.size) await this.fetch(entry, part, signal, active);
    this.update(entry.id, { status: "verifying" });
    const sha256 = await this.hashes.of(part, signal);
    if (sha256 !== entry.sha256) {
      rmSync(part, { force: true });
      throw new ModelError("The file didn't match its published checksum, so it was deleted. Retry to download it again.");
    }
    signal.throwIfAborted();
    try {
      this.handlers.inspect(entry, part);
    } catch (error) {
      rmSync(part, { force: true });
      throw error;
    }
    publish(part, entry.target);
    this.hashes.remember(entry.target, sha256);
    return this.handlers.finish(entry, entry.target);
  }

  private async fetch(entry: Saved, part: string, signal: AbortSignal, active: Active) {
    const stalled = new AbortController();
    const both = AbortSignal.any([signal, stalled.signal]);
    let received = partSize(entry);
    // The address names the exact commit, so a partial file always continues the same content.
    const response = await this.handlers.open(entry, { headers: received > 0 ? { Range: `bytes=${received}-` } : {}, signal: both });
    if (/^(text\/|application\/(json|xml|xhtml))/i.test(response.headers.get("content-type") ?? "")) {
      await response.body?.cancel();
      throw new ModelError("The server sent a web page or a message instead of the file, so nothing was saved. Open the model's page to see whether it needs access.");
    }
    const range = /^bytes (\d+)-\d+\/(\d+)$/.exec(response.headers.get("content-range") ?? "");
    const total = range ? Number(range[2]) : Number(response.headers.get("content-length") ?? entry.size);
    if (response.status === 206 ? !range || Number(range[1]) !== received || total !== entry.size : total !== entry.size) {
      await response.body?.cancel();
      throw new ModelError("The download server sent a file of the wrong size, so it wasn't used.");
    }
    if (response.status !== 206) received = 0; // it started again from the beginning
    const file = await open(part, received > 0 ? "a" : "w", 0o600);
    let timer = setTimeout(() => stalled.abort(), STALL_MS);
    let since = { at: Date.now(), received };
    let checked = received;
    try {
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        clearTimeout(timer);
        timer = setTimeout(() => stalled.abort(), STALL_MS);
        signal.throwIfAborted();
        received += chunk.length;
        if (received > entry.size) throw new ModelError("The download is larger than expected, so it was stopped.");
        await file.writeFile(chunk);
        const elapsed = Date.now() - since.at;
        if (elapsed >= 1000) {
          active.speed = ((received - since.received) / elapsed) * 1000;
          since = { at: Date.now(), received };
        }
        if (received - checked >= CHECK_SPACE_EVERY) {
          checked = received;
          if (this.free(entry.folder) < SPARE / 2) throw new ModelError("The drive is almost full, so the download stopped. Free some space, then retry.");
        }
      }
      await file.sync();
    } finally {
      clearTimeout(timer);
      await file.close();
    }
    if (received !== entry.size) throw new HubError("The connection ended early.", 502, true);
  }

  private find(id: string) {
    const entry = this.saved.find((each) => each.id === id);
    if (!entry) throw new ModelError("That download isn't in the list anymore.");
    return entry;
  }

  private update(id: string, change: Partial<Saved>) {
    this.change(this.saved.map((each) => (each.id === id ? { ...each, ...change } : each)));
  }

  private change(next: Saved[]) {
    this.saved = next;
    writeFileSync(`${this.file}.tmp`, JSON.stringify(next, null, 2), { mode: 0o600, flush: true });
    renameSync(`${this.file}.tmp`, this.file);
  }
}

export const gigabytes = (bytes: number) => `${(bytes / 1e9).toFixed(1)} GB`;

const partOf = ({ id, target, part }: Pick<Saved, "id" | "target" | "part">) => path.join(path.dirname(target), part ?? `.${id}.part`);

function partSize(entry: Pick<Saved, "id" | "target" | "part">) {
  try {
    return statSync(partOf(entry)).size;
  } catch {
    return 0;
  }
}

function read(file: string): Saved[] {
  try {
    const saved = JSON.parse(readFileSync(file, "utf8"));
    return Array.isArray(saved) ? saved.map((each) => ({ kind: "model", title: each.file, ...each })) : [];
  } catch {
    return [];
  }
}

/** Says nothing about the other files, unlike a refused key or a full drive. */
const onlyThisFile = (error: unknown) => error instanceof ModelError || (error instanceof HubError && error.httpStatus === 404);

function explain(error: unknown): { message: string; temporary: boolean; waitMs: number } {
  if (error instanceof HubError) return { message: error.message, temporary: error.temporary, waitMs: error.retryAfterMs };
  const final = (message: string) => ({ message, temporary: false, waitMs: 0 });
  if (error instanceof ModelError) return final(error.message);
  const code = (error as NodeJS.ErrnoException)?.code;
  if (code === "ENOSPC") return final("The drive is full, so the download stopped. Free some space, then retry.");
  if (code === "EACCES" || code === "EROFS" || code === "EPERM") return final("The folder can't be written to. Choose another one.");
  if (code === "EIO" || code === "ENXIO" || code === "ENODEV" || code === "ENOENT") return final("The drive stopped answering. Connect it, then retry.");
  return { message: "The connection was interrupted.", temporary: true, waitMs: 0 };
}
