import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { judge, type Judgement, type Quality, type Seen } from "../../quality";
import type { Db } from "../db";
import type { TrainerEngine } from "../training/python";

const AT_ONCE = 60;
const SIDE = 1024;
const AGAIN_MS = 10 * 60_000;

interface Options {
  db: Db;
  /** The trainer's own folder, which its service can read too. */
  folder: string;
  engine: Pick<TrainerEngine, "ready" | "off" | "run">;
  /** A training goes first. */
  busy: () => boolean;
  /** Every photograph that may become somebody's cover. */
  pictures: () => { sha256: string; file: string }[];
}

/** Looks at photographs with the face detector that came with the trainer. On the processor, on this computer, and once per content. */
export class Qualities {
  private known: Map<string, Quality> | null = null;
  private seen: { stamp: string; all: Map<string, Seen> } | null = null;
  private working: Promise<void> | null = null;
  private after = 0;
  private closed = false;

  constructor(private readonly options: Options) {}

  private all() {
    return (this.known ??= new Map((this.options.db.prepare("SELECT sha256, value FROM picture_quality").all() as { sha256: string; value: string }[]).map(({ sha256, value }) => [sha256, JSON.parse(value) as Quality])));
  }

  /** What the vision model said about each photograph, as far as it is known. */
  private words() {
    const stamp = Object.values(this.options.db.prepare("SELECT count(*), max(at) FROM image_prompts").get() as object).join("-");
    if (this.seen?.stamp !== stamp) {
      const rows = this.options.db.prepare("SELECT sha256, analysis FROM image_prompts WHERE analysis IS NOT NULL").all() as { sha256: string; analysis: string }[];
      this.seen = { stamp, all: new Map(rows.map(({ sha256, analysis }) => { const { expression = "", accessories = "" } = JSON.parse(analysis) as Partial<Seen>; return [sha256, { expression, accessories }]; })) };
    }
    return this.seen.all;
  }

  of(sha256: string): (Judgement & { faces: number; print: string }) | null {
    const quality = this.all().get(sha256);
    return quality ? { ...judge(quality, this.words().get(sha256)), faces: quality.faces, print: quality.print } : null;
  }

  /** Looks the same for the same photograph. A picture that can't be read has none. */
  print(sha256: string): string | null {
    const print = this.all().get(sha256)?.print;
    return print && !/^0+$/.test(print) ? print : null;
  }

  /** The best portrait among them, or null while no face is known in any. */
  best(images: readonly string[]): string | null {
    let best: { sha256: string; score: number } | null = null;
    for (const sha256 of images) {
      const found = this.of(sha256);
      if (found && found.faces > 0 && found.score > (best?.score ?? -1)) best = { sha256, score: found.score };
    }
    return best?.sha256 ?? null;
  }

  tick() {
    const { engine, busy } = this.options;
    if (this.closed || this.working || Date.now() < this.after || !engine.ready || engine.off || busy()) return;
    const known = this.all();
    const open = [...new Map(this.options.pictures().filter(({ sha256 }) => !known.has(sha256)).map((each) => [each.sha256, each])).values()].slice(0, AT_ONCE);
    if (open.length === 0) return;
    this.working = this.look(open).catch((error: unknown) => {
      this.after = Date.now() + AGAIN_MS;
      console.error("[azulejo] photographs couldn't be judged:", error instanceof Error ? error.message : "unknown error");
    }).finally(() => (this.working = null));
  }

  private async look(open: { sha256: string; file: string }[]) {
    const { default: sharp } = await import("sharp");
    const folder = path.join(this.options.folder, ".engine", `.look-${randomUUID()}`);
    mkdirSync(folder, { mode: 0o700 });
    try {
      const files: { sha256: string; file: string; width: number; height: number }[] = [];
      for (const { sha256, file } of open) {
        const small = path.join(folder, `${sha256}.png`);
        try {
          const { width, height, autoOrient } = await sharp(file).metadata();
          await sharp(file).rotate().resize({ width: SIDE, height: SIDE, fit: "inside", withoutEnlargement: true }).removeAlpha().png({ compressionLevel: 1 }).toFile(small);
          files.push({ sha256, file: small, width: autoOrient?.width ?? width, height: autoOrient?.height ?? height });
        } catch {
          this.keep(sha256, { width: 0, height: 0, faces: 0, box: null, sure: 0, turn: 0, sharp: 0, light: 0, contrast: 0, print: "0" }); // it can't be read, so it isn't tried again
        }
        if (this.closed) return;
      }
      const found = files.length > 0 ? await this.options.engine.run<{ pictures: Omit<Quality, "width" | "height">[] }>("look", { files: files.map(({ file }) => file) }) : { pictures: [] };
      if (this.closed) return;
      this.options.db.transaction(() => found.pictures.forEach((each, at) => this.keep(files[at].sha256, { ...each, width: files[at].width, height: files[at].height })))();
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }

  private keep(sha256: string, quality: Quality) {
    this.options.db.prepare("INSERT OR REPLACE INTO picture_quality (sha256, value, at) VALUES (?, ?, ?)").run(sha256, JSON.stringify(quality), Date.now());
    this.all().set(sha256, quality);
  }

  async close() {
    this.closed = true;
    await Promise.race([this.working, new Promise((resolve) => setTimeout(resolve, 5000))]);
  }
}
