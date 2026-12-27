import { createHash } from "node:crypto";
import { closeSync, createReadStream, openSync, readFileSync, readSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

const SAMPLE = 1 << 20;

/** SHA-256 of model files. Reading gigabytes takes seconds, so results are kept until a file changes. */
export class FileHashes {
  private readonly file: string;
  private readonly saved: Record<string, string>;
  private readonly running = new Map<string, Promise<string>>();

  constructor(folder: string) {
    this.file = path.join(folder, "hashes.json");
    try {
      this.saved = JSON.parse(readFileSync(this.file, "utf8"));
    } catch {
      this.saved = {};
    }
  }

  peek(file: string): string | null {
    return this.saved[key(file)] ?? null;
  }

  /** Whether reading the file again is unnecessary. */
  known(file: string) {
    try {
      return this.peek(file) !== null;
    } catch {
      return false;
    }
  }

  of(file: string, signal?: AbortSignal): Promise<string> {
    const id = key(file);
    if (this.saved[id]) return Promise.resolve(this.saved[id]);
    let work = this.running.get(id);
    if (!work) {
      work = digest(file, signal)
        .then((sha256) => {
          if (key(file) === id) this.remember(file, sha256); // unchanged while it was read
          return sha256;
        })
        .finally(() => this.running.delete(id));
      this.running.set(id, work);
    }
    return work;
  }

  remember(file: string, sha256: string) {
    this.saved[key(file)] = sha256;
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.saved, null, 2), { mode: 0o600 });
    renameSync(`${this.file}.tmp`, this.file);
  }

  /** Whether two files have the same content. Files that differ are almost always told apart at once. */
  async same(a: string, b: string) {
    return looksSame(a, b) && (await this.of(a)) === (await this.of(b));
  }
}

/** Changes whenever a file is replaced or written to, but not when it is renamed. */
export function key(file: string) {
  const { dev, ino, size, mtimeNs } = statSync(file, { bigint: true });
  return `${dev}:${ino}:${size}:${mtimeNs}`;
}

async function digest(file: string, signal?: AbortSignal) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file, { highWaterMark: SAMPLE, signal })) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

/** Compares the size and three samples. Enough to group files in a list, not to call them identical. */
export function looksSame(a: string, b: string) {
  const size = statSync(a).size;
  return size === statSync(b).size && [0, Math.max(0, Math.floor(size / 2)), Math.max(0, size - SAMPLE)].every((at) => sample(a, at).equals(sample(b, at)));
}

function sample(file: string, at: number) {
  const fd = openSync(file, "r");
  try {
    const bytes = Buffer.alloc(SAMPLE);
    return bytes.subarray(0, readSync(fd, bytes, 0, SAMPLE, at));
  } finally {
    closeSync(fd);
  }
}
