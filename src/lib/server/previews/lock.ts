import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { save } from "../training/store";

const STALE_MS = 15_000;

/** Keeps two copies of the app from writing to one shared folder at the same time. */
export class FolderLock {
  private readonly id = randomUUID();
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly file: string) {}

  elsewhere(): boolean {
    if (!existsSync(this.file)) return false;
    try {
      const { id, at } = JSON.parse(readFileSync(this.file, "utf8")) as { id: string; at: number };
      return id !== this.id && Date.now() - at < STALE_MS;
    } catch {
      return false; // it went away just now
    }
  }

  /** False when another copy works there. The folder must exist. */
  take(): boolean {
    if (this.timer) return true;
    if (this.elsewhere()) return false;
    const mark = () => save(this.file, { id: this.id, at: Date.now() });
    mark();
    this.timer = setInterval(() => {
      try {
        mark();
      } catch {
        // The drive is gone. The work that needs it says so.
      }
    }, STALE_MS / 3);
    this.timer.unref();
    return true;
  }

  release() {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
    rmSync(this.file, { force: true });
  }
}
