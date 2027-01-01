import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import http from "node:http";

const USED = "Waiting for the graphics card: Fooocus is using it. This starts by itself afterwards.";
const SAY_MS = 500;
const AGAIN_MS = 1000;
/** An update replaces the manager. For this long its absence doesn't mean that nobody shares the card. */
const UPDATE_MS = 15_000;

interface Options {
  /** See Fooocus: the manager's socket file in Docker, or the manager itself. */
  socket: string | null;
  tool: string;
}

interface Link {
  close: () => void;
}

/**
 * The graphics card, which the studio shares with Fooocus. Whoever needs it takes it first and leaves it afterwards.
 * Parts of the studio can have it together, because they see each other. The manager keeps a lock for as long as a
 * connection is open, so the card is free again even if the studio crashes. Without a manager there is nothing to share.
 */
export class Card {
  private readonly users = new Set<string>();
  /** Says who left, for those who still wait. */
  private readonly left = new EventEmitter();
  /** When the manager was there last. */
  private seen = -Infinity;
  private link: Link | null = null;
  private opening: Promise<boolean> | null = null;
  /** Ends a request that still waits for Fooocus. */
  private giveUp: (() => void) | null = null;
  private again: NodeJS.Timeout | null = null;
  private closed = false;

  constructor(private readonly options: Options) {}

  /**
   * Waits until Fooocus is done, with its place in line. False if `leave` was called in the meantime, or if an older
   * manager said that the card is in use: then ask again. `waiting` gets a sentence for the user if it takes a moment.
   */
  async take(who: string, waiting: (message: string) => unknown = () => undefined): Promise<boolean> {
    if (this.closed) return false;
    this.users.add(who);
    if (this.link) return true;
    const late = setTimeout(waiting, SAY_MS, USED);
    let gone = () => {};
    const left = new Promise<"left">((resolve) => this.left.once(who, (gone = () => resolve("left"))));
    const taken = await Promise.race([this.open(), left]); // the others may still wait
    this.left.off(who, gone);
    clearTimeout(late);
    if (taken === "left") return false;
    if (taken) return this.users.has(who);
    this.users.delete(who);
    waiting(USED);
    return false;
  }

  /** Asks until it is lent. False when `over` says that nobody needs it anymore. */
  static async wait(card: Pick<Card, "take" | "leave">, who: string, waiting: (message: string) => unknown, over: () => boolean) {
    while (!over()) {
      if (await card.take(who, waiting)) {
        if (!over()) return true;
        card.leave(who);
      } else await new Promise((resolve) => setTimeout(resolve, AGAIN_MS));
    }
    return false;
  }

  leave(who: string) {
    this.users.delete(who);
    this.left.emit(who);
    if (this.users.size > 0) return;
    if (this.again) clearTimeout(this.again);
    this.again = null;
    const { link } = this;
    this.link = null;
    link?.close();
    this.giveUp?.();
  }

  close() {
    this.closed = true;
    for (const who of [...this.users]) this.leave(who);
  }

  /** True when it was lent, or when there is nobody to ask. */
  private open(): Promise<boolean> {
    return (this.opening ??= (async () => {
      const answer = await (this.options.socket ? this.throughSocket(this.options.socket) : this.directly());
      this.opening = this.giveUp = null;
      if (answer === "used") return false;
      if (this.users.size === 0) answer?.close(); // nobody needs it anymore
      else if (answer) this.link = answer;
      else if (this.options.socket) this.askAgain(); // the manager may start while this is in use, and Fooocus after it
      return true;
    })());
  }

  /** The manager ended, for example because it was updated. The card is still in use here, so it is asked for again. */
  private lost(link: Link) {
    if (this.link !== link) return;
    this.link = null;
    this.askAgain();
  }

  private askAgain() {
    if (this.again) return;
    this.again = setTimeout(async () => {
      this.again = null;
      if (this.closed || this.users.size === 0 || this.link) return;
      await this.open();
      if (this.users.size > 0 && !this.link) this.askAgain();
    }, AGAIN_MS);
    this.again.unref();
  }

  private throughSocket(socketPath: string) {
    return new Promise<Link | "used" | null>((resolve) => {
      const request = http.request({ socketPath, path: "/card", method: "POST" }, (response) => {
        response.on("error", () => undefined).resume();
        this.seen = Date.now();
        if (response.statusCode !== 200) return resolve(response.statusCode === 409 ? "used" : null); // an older manager doesn't know this
        const link = { close: () => request.destroy() };
        request.once("close", () => ((this.seen = Date.now()), this.lost(link)));
        resolve(link);
      });
      this.giveUp = () => (resolve("used"), request.destroy()); // whoever asks in this moment has to ask again
      request.on("error", ({ code }: NodeJS.ErrnoException) => {
        const nobody = code === "ENOENT" || code === "ECONNREFUSED";
        if (!nobody) this.seen = Date.now(); // it ended while this waited, so Fooocus may still use the card
        resolve(nobody && Date.now() - this.seen > UPDATE_MS ? null : "used");
      });
      request.end();
    });
  }

  private directly() {
    return new Promise<Link | "used" | null>((resolve) => {
      if (process.platform !== "linux" || !existsSync(/* turbopackIgnore: true */ this.options.tool)) return resolve(null);
      const child = spawn("python3", ["-I", "-B", this.options.tool, "card"], { stdio: ["pipe", "pipe", "ignore"] });
      const link = { close: () => child.stdin.end() };
      this.giveUp = () => (resolve("used"), link.close());
      child.stdin.on("error", () => undefined);
      child.stdout.once("data", (line: Buffer) => resolve(line.includes("true") ? link : "used"));
      child.once("error", () => resolve(null));
      child.once("close", () => (resolve(null), this.lost(link)));
    });
  }
}
