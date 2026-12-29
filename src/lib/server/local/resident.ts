import type { ChildProcess } from "node:child_process";
import { constants, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { copyFile } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnBound } from "../platform";

const START_MS = 60_000;
const ASK_MS = 100;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface Painted {
  /** The picture, or null when it didn't work. The reason is in the program's output. */
  bytes: Buffer | null;
}

/**
 * The engine's own server (sd-server), which keeps a model in the graphics memory between pictures. It is only
 * reachable through a socket in a private folder, never through the network. It only makes things faster: whenever
 * it can't do something, sd-cli does it.
 */
export class Resident {
  /** What it has loaded, or null when it isn't running. */
  key: string | null = null;
  child: ChildProcess | null = null;
  private folder: string | null = null;
  private ended: Promise<void> = Promise.resolve();
  private readonly copies = new Map<string, string>();
  /** Gets everything that the program says. */
  private listen: (chunk: Buffer) => void = () => undefined;

  constructor(private readonly program: string, private readonly work: string, private readonly env: () => NodeJS.ProcessEnv,
    /** Keeps an eye on its memory. */
    private readonly guard: (child: ChildProcess) => void = () => undefined) {}

  get available() {
    return existsSync(this.program);
  }

  /** Starts it with this model, unless it has it already. */
  async open(key: string, args: readonly string[], listen: (chunk: Buffer) => void): Promise<boolean> {
    this.listen = listen;
    if (this.key === key) return true;
    await this.stop();
    rmSync(this.work, { recursive: true, force: true });
    mkdirSync(this.work, { recursive: true, mode: 0o700 });
    this.folder = mkdtempSync(path.join(tmpdir(), "oga-")); // a socket's path has to be short
    const child = spawnBound("KILL", this.program, ["-l", this.socket, "--lora-model-dir", this.work, ...args], { cwd: this.work, env: this.env(), stdio: ["ignore", "pipe", "pipe"] });
    this.guard(child);
    this.child = child;
    this.key = key;
    const { folder } = this;
    this.ended = new Promise((resolve) => {
      const end = () => {
        rmSync(folder!, { recursive: true, force: true });
        if (this.child === child) this.forget();
        resolve();
      };
      child.once("error", end);
      child.once("exit", end);
    });
    const hear = (chunk: Buffer) => this.listen(chunk);
    child.stdout!.on("data", hear);
    child.stderr!.on("data", hear);
    for (const until = Date.now() + START_MS; this.child === child && Date.now() < until; await pause(ASK_MS)) if (await this.ask("GET", "/sdcpp/v1/capabilities").then(() => true, () => false)) return true;
    if (this.child === child) await this.stop();
    return false;
  }

  /** The name under which it knows a LoRA. It only reads files inside its own folder, so each one is copied there once. */
  async lora(sha256: string, file: string): Promise<string> {
    const known = this.copies.get(sha256);
    if (known) return known;
    const name = `${sha256}.safetensors`;
    await copyFile(file, path.join(this.work, name), constants.COPYFILE_FICLONE);
    this.copies.set(sha256, name);
    return name;
  }

  async paint(body: object): Promise<Painted> {
    try {
      const { id } = (await this.ask("POST", "/sdcpp/v1/img_gen", body)) as { id?: string };
      if (!id) return { bytes: null };
      for (;; await pause(ASK_MS)) {
        const job = (await this.ask("GET", `/sdcpp/v1/jobs/${encodeURIComponent(id)}`)) as { status?: string; result?: { images?: { b64_json?: string }[] } };
        if (job.status === "queued" || job.status === "generating") continue;
        const picture = job.status === "completed" ? job.result?.images?.[0]?.b64_json : null;
        return { bytes: picture ? Buffer.from(picture, "base64") : null };
      }
    } catch {
      return { bytes: null }; // it ended
    }
  }

  /** Gives the graphics memory back. */
  async stop() {
    this.key = null; // nobody may use it while it ends
    this.child?.kill("SIGKILL"); // it keeps nothing worth saving
    await this.ended;
  }

  private forget() {
    this.child = null;
    this.key = null;
    this.copies.clear();
    this.listen = () => undefined;
    rmSync(this.work, { recursive: true, force: true });
  }

  private get socket() {
    return path.join(this.folder!, "s.sock");
  }

  private ask(method: string, address: string, body?: object): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const request = http.request({ socketPath: this.socket, method, path: address, headers: { "Content-Type": "application/json" } }, (answer) => {
        const chunks: Buffer[] = [];
        answer.on("data", (chunk: Buffer) => chunks.push(chunk));
        answer.once("error", reject);
        answer.once("end", () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString()));
          } catch (error) {
            reject(error as Error);
          }
        });
      });
      request.once("error", reject);
      request.end(body && JSON.stringify(body));
    });
  }
}
