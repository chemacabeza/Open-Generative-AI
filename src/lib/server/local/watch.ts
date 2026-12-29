const EVERY_MS = 1500;
/** Files that keep changing hold back a refresh, but not forever. */
const MAX_WAIT_MS = 10_000;
/** Nobody is looking anymore. The page asks once a second. */
const IDLE_MS = 10_000;

/** What is in the folders: something that changes with the file, by path. */
export type Snapshot = ReadonlyMap<string, string>;

/**
 * Notices finished changes in folders, for as long as somebody looks at the list.
 * It compares listings instead of waiting for file events, which don't tell about
 * drives that come and go, or about some network drives.
 */
export class FolderWatch {
  private timer: NodeJS.Timeout | null = null;
  private wantedAt = 0;
  private checking = false;
  private closed = false;
  /** The last listing, and what the last refresh was based on. */
  private seen: Snapshot | null = null;
  private known: Snapshot = new Map();
  private since: number | null = null;

  constructor(
    private readonly look: () => Promise<Snapshot>,
    private readonly refresh: () => Promise<void>,
  ) {}

  get running() {
    return this.timer !== null;
  }

  /** Watches for a little longer. */
  keep() {
    if (this.closed) return;
    this.wantedAt = Date.now();
    this.timer ??= setInterval(() => {
      if (Date.now() - this.wantedAt > IDLE_MS) return this.stop();
      this.check().catch((error: unknown) => console.error("[azulejo] checking the LoRA folders failed:", error instanceof Error ? error.message : "unknown error"));
    }, EVERY_MS).unref();
  }

  /** Refreshes once after everything new, changed or gone looks the same twice in a row. */
  async check(now = Date.now()) {
    if (this.checking || this.closed) return;
    this.checking = true;
    try {
      const before = this.seen;
      const seen = await this.look();
      this.seen = seen;
      if (!before || this.closed) return;
      const next = new Map<string, string>();
      let moving = false;
      for (const file of new Set([...before.keys(), ...seen.keys()])) {
        const settled = before.get(file) === seen.get(file);
        const state = settled ? seen.get(file) : this.known.get(file);
        if (!settled) moving = true;
        if (state !== undefined) next.set(file, state);
      }
      if (moving) this.since ??= now;
      if (next.size === this.known.size && [...next].every(([file, state]) => this.known.get(file) === state)) {
        if (!moving) this.since = null;
        return;
      }
      if (moving && now - this.since! < MAX_WAIT_MS) return;
      await this.refresh();
      this.known = next;
      this.since = null;
    } finally {
      this.checking = false;
    }
  }

  private stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  close() {
    this.closed = true;
    this.stop();
  }
}
