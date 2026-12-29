import { spawn, type ChildProcess } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { spawnBound } from "../platform";
import { TrainingError } from "./store";

/** Must match VERSION in training/setup.sh. */
const VERSION = "1";

/** In Docker, its programs run in a container of their own, which writes a file next to its socket while it lives. */
export interface TrainerService {
  socket: string;
  client: string;
}
const OFF = "The training service isn’t running. Start it with ./run.sh training";

/** The trainer that training/setup.sh installs on the shared drive, and the scripts that come with this app. */
export class TrainerEngine {
  readonly folder: string;
  readonly python: string;
  private installing: { child: ChildProcess; last: string } | null = null;
  private problem: string | null = null;

  constructor(
    private readonly training: string,
    readonly scripts: string,
    private readonly service: TrainerService | null = null,
  ) {
    this.folder = path.join(training, ".engine");
    this.python = path.join(this.folder, "venv/bin/python");
  }

  /** Why nothing can run now, though it is installed. */
  get off(): string | null {
    if (!this.service) return null;
    const alive = statSync(`${this.service.socket}.alive`, { throwIfNoEntry: false });
    return alive && Date.now() - alive.mtimeMs < 20_000 ? null : OFF;
  }

  /** The same program here, or in the service. */
  private command(...args: string[]): [string, ...string[]] {
    return this.service ? [process.execPath, this.service.client, this.python, ...args] : [this.python, ...args];
  }

  private mustRun() {
    if (!this.ready) throw new TrainingError("Install the trainer first. It is under Training Configuration.");
    if (this.off) throw new TrainingError(this.off);
  }

  get ready() {
    const file = path.join(this.folder, "version");
    return existsSync(file) && readFileSync(file, "utf8").trim() === VERSION && existsSync(this.python);
  }

  view() {
    if (this.installing) return { state: "installing" as const, message: this.installing.last };
    if (this.ready && this.off) return { state: "off" as const, message: this.off };
    return this.ready ? { state: "ready" as const, message: null } : { state: "missing" as const, message: this.problem };
  }

  install() {
    if (this.installing || this.ready) return;
    this.problem = null;
    const child = spawn("/bin/bash", [path.join(this.scripts, process.platform === "darwin" ? "setup-macos.sh" : "setup.sh"), this.training], { env: this.environment(false), stdio: ["ignore", "pipe", "pipe"] });
    const job = { child, last: "Starting." };
    this.installing = job;
    let failure = "";
    const read = (chunk: Buffer) => {
      for (const line of chunk.toString().split("\n").filter(Boolean)) {
        if (line.startsWith("ERROR ")) failure ||= line.slice(6);
        else if (line.startsWith("STEP ")) job.last = `Step ${line.slice(5)}`;
      }
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    child.once("error", () => (failure ||= "The installer couldn't be started."));
    child.once("close", (code) => {
      this.installing = null;
      if (code !== 0) this.problem = failure || "The trainer couldn't be installed. Try again to continue where it stopped.";
    });
  }

  /** Runs one task of training/tool.py. */
  async run<T>(task: string, request: object, onProgress: (done: number, total: number, label: string) => void = () => undefined): Promise<T> {
    this.mustRun();
    const [program, ...rest] = this.command("-u", path.join(this.scripts, "tool.py"), task);
    const child = spawn(program, rest, { env: this.environment(true), stdio: ["pipe", "pipe", "pipe"] });
    this.tasks.add(child);
    let answer: string | null = null;
    let errors = "";
    let line = "";
    child.stdout.on("data", (chunk: Buffer) => {
      const lines = (line + chunk.toString()).split("\n");
      line = lines.pop()!;
      for (const each of lines) {
        const [, done, total, label] = /^PROGRESS (\d+) (\d+) (.+)$/.exec(each) ?? [];
        if (label) onProgress(Number(done), Number(total), label);
        else if (each.startsWith("ANSWER ")) answer = each.slice(7);
      }
    });
    child.stderr.on("data", (chunk: Buffer) => (errors = (errors + chunk.toString()).slice(-4000)));
    child.stdin.on("error", () => undefined);
    child.stdin.end(JSON.stringify(request));
    const code = await new Promise<number | null>((resolve) => {
      child.once("error", () => resolve(null));
      child.once("close", resolve);
    });
    this.tasks.delete(child);
    if (code !== 0 || answer === null) {
      console.error(`[azulejo] training task ${task} failed:`, errors.split("\n").slice(-6).join("\n"));
      throw new TrainingError(/out of memory/i.test(errors) ? "The graphics card has too little free memory. Wait for other work to finish, then try again." : "That step failed. Details are in the app's log.", 500);
    }
    return JSON.parse(answer) as T;
  }

  /** A trainer writes to a log file, and gets a signal if this process dies. */
  train(script: string, args: string[], log: string): ChildProcess {
    mkdirSync(path.dirname(log), { recursive: true });
    const [program, ...rest] = this.command("-u", path.join(this.scripts, "run.py"), path.join(this.folder, "sd-scripts", script), ...args);
    const child = spawnBound("TERM", program, rest, {
      cwd: path.join(this.folder, "sd-scripts"),
      env: this.environment(true),
      stdio: ["ignore", "pipe", "pipe"],
    });
    const file = createWriteStream(log, { flags: "a" });
    child.stdout!.pipe(file, { end: false });
    child.stderr!.pipe(file, { end: false });
    child.once("close", () => file.end());
    return child;
  }

  close() {
    this.installing?.child.kill();
    for (const child of this.tasks) child.kill();
  }

  private readonly tasks = new Set<ChildProcess>();

  /** Only what is needed: no keys, everything on the shared drive, and no network once it is installed. */
  private environment(offline: boolean): NodeJS.ProcessEnv {
    const own = path.join(this.folder, "home");
    if (existsSync(this.folder)) mkdirSync(own, { recursive: true });
    return {
      PATH: "/usr/local/bin:/usr/bin:/bin",
      HOME: existsSync(own) ? own : "/tmp",
      LANG: "C.UTF-8",
      AZULEJO_TRAINER: this.folder,
      HF_HOME: path.join(this.folder, "hf"),
      HF_HUB_DISABLE_TELEMETRY: "1",
      PYTHONDONTWRITEBYTECODE: "1",
      ...(this.service && { AZULEJO_TRAINER_SOCKET: this.service.socket }),
      ...(offline && { HF_HUB_OFFLINE: "1", TRANSFORMERS_OFFLINE: "1" }),
    } as unknown as NodeJS.ProcessEnv;
  }
}
