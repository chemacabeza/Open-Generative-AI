import { closeSync, fsyncSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, statSync, writeSync } from "node:fs";
import path from "node:path";
import { isRequestId } from "./validation";

const FILE = /^([0-9a-f-]{36})(?:-([1-9]\d?))?\.(png|jpg|webp|mp4|mov|webm|m4a|wav|ogg|flac|mp3)$/;
const STALE_TEMP_MS = 10 * 60_000;

export class ImageStorage {
  private readonly dir: string;

  constructor(dataDir: string) {
    this.dir = path.join(dataDir, "images");
    mkdirSync(this.dir, { recursive: true });
  }

  /** Write, flush, then rename, so a crash leaves either no file or a whole one. */
  save(id: string, ext: string, bytes: Buffer, part = 0): string {
    const name = `${id}${part ? `-${part}` : ""}.${ext}`;
    const temp = path.join(this.dir, `.${id}.${process.pid}.tmp`);
    const fd = openSync(temp, "w", 0o600);
    try {
      for (let at = 0; at < bytes.length; ) at += writeSync(fd, bytes, at);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temp, this.resolve(name));
    return name;
  }

  /** Only names this class creates are accepted, so a path can never leave the image folder. */
  resolve(name: string): string {
    const match = FILE.exec(name);
    if (!match || !isRequestId(match[1])) throw new Error("Unexpected image file name");
    return path.join(this.dir, name);
  }

  remove(name: string) {
    rmSync(this.resolve(name), { force: true });
  }

  removeStaleTemps(now: number) {
    for (const name of readdirSync(this.dir)) {
      const file = path.join(this.dir, name);
      if (name.endsWith(".tmp") && now - statSync(file).mtimeMs > STALE_TEMP_MS) rmSync(file, { force: true });
    }
  }
}
