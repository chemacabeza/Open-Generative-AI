import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import http from "node:http";
import { FOOOCUS_ACTIONS, type FooocusAction, type FooocusView } from "../fooocus";
import { KnownError } from "./errors";

export class FooocusError extends KnownError {}

const OFFLINE: FooocusView = { state: "offline", problem: null, version: null, url: null, port: null, startedAt: null, gpu: null, models: null };
const PATIENCE_MS = 60_000; // stopping waits for the program, and looking for models reads many files

interface Options {
  /** The manager's socket file, in Docker. Programs on the computer can't be started from a container. */
  socket: string | null;
  /** The manager itself, where the studio runs on the computer directly. */
  tool: string;
  /** Why it can't be started from here at all, or null. */
  off?: string | null;
  /** What needs the graphics card now, or null. */
  busy: () => string | null;
  /** Called before it uses that card. */
  onStart?: () => Promise<void>;
}

/** Nobody is there to ask. */
class Gone extends Error {}

/** Passes on a few fixed requests to the program that looks after Fooocus. It never sends a path, an option or a prompt. */
export class Fooocus {
  constructor(private readonly options: Options) {}

  async view(): Promise<FooocusView> {
    try {
      return await this.ask("status");
    } catch (error) {
      if (error instanceof Gone) return OFFLINE;
      throw error;
    }
  }

  async act(action: unknown): Promise<FooocusView> {
    if (!FOOOCUS_ACTIONS.includes(action as FooocusAction)) throw new FooocusError("Fooocus can be started, stopped and restarted, and its models can be looked for.");
    const starts = action === "start" || action === "restart";
    if (starts && this.options.off) throw new FooocusError(this.options.off, 409);
    const busy = starts ? this.options.busy() : null;
    if (busy) throw new FooocusError(`${busy}, and both don’t fit on the graphics card. Start Fooocus when that is done.`, 409);
    if (starts) await this.options.onStart?.();
    try {
      return await this.ask(action as FooocusAction);
    } catch (error) {
      if (error instanceof Gone) throw new FooocusError("Nothing on this computer answers for Fooocus. Run ./run.sh fooocus, and try again.", 503);
      throw error;
    }
  }

  private async ask(action: FooocusAction | "status"): Promise<FooocusView> {
    const { code, answer } = this.options.socket ? await this.throughSocket(this.options.socket, action) : await this.directly(action);
    if (code === 200) return answer as FooocusView;
    throw new FooocusError((answer as { error?: string }).error ?? "Fooocus gave no answer that the studio understands.", code === 409 ? 409 : 502);
  }

  private throughSocket(socketPath: string, action: string) {
    return new Promise<{ code: number; answer: unknown }>((resolve, reject) => {
      const request = http.request({ socketPath, path: `/${action}`, method: action === "status" ? "GET" : "POST", timeout: PATIENCE_MS }, (response) => {
        let text = "";
        response.setEncoding("utf8").on("data", (chunk) => (text += chunk));
        response.on("error", () => reject(new Gone()));
        response.on("end", () => {
          try {
            resolve({ code: response.statusCode ?? 502, answer: JSON.parse(text) });
          } catch {
            reject(new Gone());
          }
        });
      });
      request.on("timeout", () => request.destroy());
      request.on("error", () => reject(new Gone()));
      request.end();
    });
  }

  private directly(action: string) {
    return new Promise<{ code: number; answer: unknown }>((resolve, reject) => {
      if (process.platform !== "linux" || !existsSync(/* turbopackIgnore: true */ this.options.tool)) return reject(new Gone());
      execFile("python3", ["-I", "-B", this.options.tool, "json", action], { timeout: PATIENCE_MS, maxBuffer: 8_000_000 }, (error, out) => {
        try {
          resolve(JSON.parse(out));
        } catch {
          reject(error ? new Gone() : new FooocusError("Fooocus gave no answer that the studio understands.", 502));
        }
      });
    });
  }
}
