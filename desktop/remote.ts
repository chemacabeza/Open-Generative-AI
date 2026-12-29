import { execFile, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { promisify } from "node:util";
import { spawnBound } from "../src/lib/server/platform";
import { writePrivate } from "./profile";

export type Mode = "local" | "remote" | "demo";
export const MODES: Record<Mode, string> = { local: "Local Apple Silicon", remote: "Remote Ubuntu RTX 4090", demo: "Demo Mode" };

export interface Address {
  host: string;
  user: string;
  /** Of its SSH server. */
  port: number;
  /** Of the studio there. */
  studio: number;
}

/** What the Settings page shows. It never holds a secret. */
export interface ExecutionView {
  mode: Mode;
  modes: Record<Mode, string>;
  address: Address | null;
  trusted: string | null;
  authorize: string | null;
  state: { state: "off" | "connecting" | "connected" | "waiting"; message: string | null };
  storage: string;
  web: string | null;
}

/** A problem worth explaining in these words. */
export class RemoteError extends Error {}

const ALIAS = "azulejo-remote";
const RETRY_MS = [2000, 5000, 10_000, 30_000];
const run = promisify(execFile);

/** Only plain names and addresses, so that nothing here can be read as an option of ssh. */
export function checkAddress(value: unknown): Address {
  const { host, user, port = 22, studio = 4321 } = (value ?? {}) as Record<string, unknown>;
  if (typeof host !== "string" || !/^[A-Za-z0-9](?:[A-Za-z0-9.:-]{0,250}[A-Za-z0-9])?$/.test(host)) throw new RemoteError("Type the computer's name or address, such as ubuntu.local or 192.168.1.20.");
  if (typeof user !== "string" || !/^[a-z_][a-z0-9_.-]{0,31}$/i.test(user)) throw new RemoteError("Type your user name on that computer.");
  for (const each of [port, studio]) if (!Number.isInteger(each) || (each as number) < 1 || (each as number) > 65535) throw new RemoteError("A port is a number from 1 to 65535.");
  return { host, user, port: port as number, studio: studio as number };
}

interface Saved {
  mode: Mode;
  address: Address | null;
  /** The remote computer's own key, once the user has compared it. */
  hostKey: string | null;
}

export const fingerprint = (key: string) => `SHA256:${createHash("sha256").update(Buffer.from(key.split(" ")[1], "base64")).digest("base64").replace(/=+$/, "")}`;

/**
 * Reaches the studio on another computer through SSH, which encrypts everything and checks both sides. The
 * studio there keeps listening to itself only: no port is opened, and no firewall changes. Nothing connects
 * until the user has entered an address, compared the computer's fingerprint and chosen Remote Mode.
 */
export class Remote {
  private saved: Saved;
  private offered: { host: string; key: string } | null = null;
  private child: ChildProcess | null = null;
  private port: number | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private wanted = false;
  private tries = 0;
  private round = 0;
  state: ExecutionView["state"] = { state: "off", message: null };

  constructor(
    private readonly folder: string,
    private readonly changed: () => void = () => undefined,
    private readonly programs = { ssh: "/usr/bin/ssh", keygen: "/usr/bin/ssh-keygen", keyscan: "/usr/bin/ssh-keyscan" },
  ) {
    this.saved = { mode: "local", address: null, hostKey: null };
    try {
      const found = JSON.parse(readFileSync(this.file("mode.json"), "utf8")) as Saved;
      const address = found.address ? checkAddress(found.address) : null;
      const hostKey = typeof found.hostKey === "string" && /^ssh-ed25519 [A-Za-z0-9+/=]+$/.test(found.hostKey) ? found.hostKey : null;
      this.saved = { mode: found.mode in MODES ? found.mode : "local", address, hostKey };
    } catch {} // the first start, or a file that can't be read
    if (this.saved.mode === "remote" && !this.ready) this.saved.mode = "local";
  }

  private file(name: string) {
    return path.join(this.folder, name);
  }

  private save() {
    mkdirSync(this.folder, { recursive: true, mode: 0o700 });
    writePrivate(this.file("mode.json"), JSON.stringify(this.saved, null, 2));
  }

  get mode() {
    return this.saved.mode;
  }
  /** Whether Remote Mode has everything it needs. */
  get ready() {
    return this.saved.address !== null && this.saved.hostKey !== null && existsSync(this.file("key"));
  }
  /** Where its studio answers on this computer, or null while it can't be reached. */
  get reachable() {
    return this.state.state === "connected" ? this.port : null;
  }

  view(): Pick<ExecutionView, "mode" | "modes" | "address" | "trusted" | "authorize" | "state"> {
    const { mode, address, hostKey } = this.saved;
    return { mode, modes: MODES, address, trusted: hostKey && fingerprint(hostKey), authorize: address && this.authorize(address), state: this.state };
  }

  /** The line for the other computer. Its options allow this key one thing: reaching the studio. */
  private authorize({ studio }: Address) {
    const file = this.file("key.pub");
    return existsSync(file) ? `restrict,port-forwarding,permitopen="127.0.0.1:${studio}",command="/bin/false" ${readFileSync(file, "utf8").trim()}` : null;
  }

  async setAddress(value: unknown) {
    const address = checkAddress(value);
    const before = this.saved.address;
    if (before?.host !== address.host || before.port !== address.port) this.saved.hostKey = null; // another computer has another key
    this.disconnect();
    this.saved.address = address;
    if (this.saved.mode === "remote" && !this.saved.hostKey) this.saved.mode = "local";
    mkdirSync(this.folder, { recursive: true, mode: 0o700 });
    if (!existsSync(this.file("key"))) await run(this.programs.keygen, ["-q", "-t", "ed25519", "-N", "", "-C", "open-generative-ai", "-f", this.file("key")]);
    this.save();
    if (this.saved.mode === "remote") this.connect();
  }

  /** Asks the computer for its key. It isn't trusted before the user has compared the fingerprint. */
  async look(): Promise<string> {
    const address = this.saved.address;
    if (!address) throw new RemoteError("Save the address first.");
    const { stdout } = await run(this.programs.keyscan, ["-T", "8", "-t", "ed25519", "-p", String(address.port), "--", address.host], { timeout: 15_000 }).catch(() => ({ stdout: "" }));
    const key = /^\S+ (ssh-ed25519 [A-Za-z0-9+/=]+)\s*$/m.exec(stdout)?.[1];
    if (!key) throw new RemoteError(`${address.host} doesn't answer. Check that it is on, that both computers are in the same network, and that its SSH server runs.`);
    this.offered = { host: `${address.host}:${address.port}`, key };
    return fingerprint(key);
  }

  trust(shown: unknown) {
    const { address } = this.saved;
    if (!address || !this.offered || this.offered.host !== `${address.host}:${address.port}` || fingerprint(this.offered.key) !== shown) throw new RemoteError("Look for the computer again first.");
    this.saved.hostKey = this.offered.key;
    this.save();
  }

  choose(mode: unknown) {
    if (typeof mode !== "string" || !(mode in MODES)) throw new RemoteError("That mode doesn't exist.");
    if (mode === "remote" && !this.ready) throw new RemoteError("Set up the remote computer in Settings first.");
    this.saved.mode = mode as Mode;
    this.save();
    if (mode === "remote") this.connect();
    else this.disconnect();
  }

  forget() {
    this.disconnect();
    this.saved = { mode: this.saved.mode === "demo" ? "demo" : "local", address: null, hostKey: null };
    for (const name of ["key", "key.pub", "known_hosts"]) rmSync(this.file(name), { force: true });
    this.save();
  }

  connect() {
    if (this.wanted) return;
    this.wanted = true;
    this.tries = 0;
    void this.dial();
  }

  disconnect() {
    this.wanted = false;
    this.round++;
    if (this.timer) clearTimeout(this.timer);
    this.child?.kill();
    this.child = null;
    this.port = null;
    this.say("off", null);
  }

  /** Connects, asks the studio there what it is, and says so. In Local Mode it hangs up again. */
  async test(): Promise<string> {
    if (!this.ready) throw new RemoteError("Save the address and confirm the computer's fingerprint first.");
    const before = this.wanted;
    this.connect();
    try {
      for (let waited = 0; waited < 20_000 && this.wanted; waited += 200) {
        if (this.reachable) return await this.describe(this.reachable);
        if (this.state.state === "waiting") throw new RemoteError(this.state.message ?? "It can't be reached.");
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      throw new RemoteError("It didn't answer in time.");
    } finally {
      if (!before) this.disconnect();
    }
  }

  private async describe(port: number) {
    const read = async <T,>(place: string) => (await (await fetch(`http://127.0.0.1:${port}${place}`, { signal: AbortSignal.timeout(10_000) })).json()) as T;
    const [gpu, local] = await Promise.all([read<{ name?: string } | null>("/api/local/gpu").catch(() => null), read<{ models?: unknown[]; loras?: unknown[] }>("/api/local").catch(() => null)]);
    return `Connected to ${gpu?.name ?? "a studio without a graphics card"}, with ${local?.models?.length ?? 0} models and ${local?.loras?.length ?? 0} LoRAs.`;
  }

  private say(state: ExecutionView["state"]["state"], message: string | null) {
    if (this.state.state === state && this.state.message === message) return;
    this.state = { state, message };
    this.changed();
  }

  private async dial() {
    const { address, hostKey } = this.saved;
    if (!this.wanted || !address || !hostKey) return;
    const round = ++this.round;
    const current = () => this.wanted && this.round === round;
    this.say("connecting", null);
    writePrivate(this.file("known_hosts"), `${ALIAS} ${hostKey}\n`);
    const port = await freePort();
    if (!current()) return;
    const options = {
      IdentitiesOnly: "yes", BatchMode: "yes", PasswordAuthentication: "no", StrictHostKeyChecking: "yes", UpdateHostKeys: "no", HostKeyAlias: ALIAS, HostKeyAlgorithms: "ssh-ed25519",
      GlobalKnownHostsFile: "/dev/null", ExitOnForwardFailure: "yes", ConnectTimeout: "10", ServerAliveInterval: "10", ServerAliveCountMax: "3", ClearAllForwardings: "no",
    };
    let said = "";
    const child = spawnBound("TERM", this.programs.ssh, [
      "-F", "/dev/null", "-N", "-T", "-i", this.file("key"),
      ...Object.entries(options).flatMap(([name, value]) => ["-o", `${name}=${value}`]), "-o", `UserKnownHostsFile="${this.file("known_hosts")}"`,
      "-L", `127.0.0.1:${port}:127.0.0.1:${address.studio}`, "-p", String(address.port), "-l", address.user, "--", address.host,
    ], { stdio: ["ignore", "ignore", "pipe"] });
    this.child = child;
    child.stderr!.on("data", (chunk: Buffer) => (said = (said + chunk.toString()).slice(-4000)));
    let over = false;
    const end = () => {
      if (over) return;
      over = true;
      if (current()) this.later(explain(said, address));
    };
    child.once("error", end);
    child.once("close", end);
    let silent: string | null = null;
    while (current() && !over) {
      const answers = await fetch(`http://127.0.0.1:${port}/api/jobs?limit=1`, { signal: AbortSignal.timeout(8000) }).then((answer) => answer.ok, () => false);
      if (!current() || over) return;
      if (answers) {
        silent = null;
        this.tries = 0;
        this.port = port;
        this.say("connected", null);
      } else if (this.port === port) {
        silent = `The studio on ${address.host} stopped answering. Pictures that are being made there continue.`;
        this.port = null;
        this.say("connecting", silent);
      } else if (/channel \d+: open failed/.test(said)) {
        over = true;
        child.kill();
        return this.later(`${address.host} was reached, but no studio answers there on port ${address.studio}. Start it there with ./run.sh.`);
      }
      await new Promise((resolve) => setTimeout(resolve, answers ? 5000 : 500));
    }
  }

  /** Only the connection is repeated. A picture is never asked for a second time. */
  private later(message: string) {
    this.child = null;
    this.port = null;
    this.say("waiting", message);
    this.timer = setTimeout(() => void this.dial(), RETRY_MS[Math.min(this.tries++, RETRY_MS.length - 1)]);
    this.timer.unref?.();
  }
}

function explain(said: string, { host, user }: Address) {
  if (/host key verification failed|identification has changed|no ed25519 host key/i.test(said)) return `${host} isn't the computer that you confirmed: its fingerprint is different. Nothing was sent. If you reinstalled it, save the address again and compare the new fingerprint.`;
  if (/permission denied/i.test(said)) return `${host} doesn't know this Mac's key yet. Add the line from Settings to ~/.ssh/authorized_keys of ${user} there.`;
  if (/refused/i.test(said)) return `${host} answers, but its SSH server doesn't run.`;
  if (/could not resolve|not known/i.test(said)) return `${host} wasn't found in the network.`;
  return `${host} can't be reached. Check that it is on and in the same network.`;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
}
