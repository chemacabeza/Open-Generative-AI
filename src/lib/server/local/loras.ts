import { mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { FAMILY_LABEL, LORA_LIMITS, type AppliedLora, type Family, type LocalLora } from "../../models";
import { inspectAdapter, type Adapter } from "./adapter";
import { ModelError } from "./checkpoint";
import { inspectImage } from "../image";
import type { FileHashes } from "./hashes";
import { detailsOf, MAX_PREVIEW, readSmall, type LoraDetails } from "./loraDetails";

export interface ScannedLora extends Adapter, Partial<LoraDetails> {
  path: string;
  size: number;
}

interface Entry extends ScannedLora {
  sha256: string;
  /** Downloaded or picked by the user, so it stays when a scanned folder is removed. */
  kept: boolean;
}

/** Nothing when the file can't be read now, so what was known stays. */
function details(file: string): Partial<LoraDetails> {
  try {
    return detailsOf(file);
  } catch {
    return {};
  }
}
const nameOf = (file: string) => path.basename(file, path.extname(file));

/**
 * Remembers where adapters are, and what is in them. Everything else refers to an
 * adapter by the SHA-256 of its whole content. Files are never moved or changed.
 */
export class LoraLibrary {
  private readonly file: string;
  private entries: Entry[];
  private pending = 0;
  /** Counts the scans, so that one that ends doesn't hide that another is still at work. */
  private scans = 0;
  private work: Promise<void> = Promise.resolve();

  constructor(
    folder: string,
    private readonly hashes: FileHashes,
  ) {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    this.file = path.join(folder, "loras.json");
    try {
      const saved: unknown = JSON.parse(readFileSync(this.file, "utf8"));
      this.entries = Array.isArray(saved) ? saved : [];
    } catch {
      this.entries = [];
    }
  }

  get checking() {
    return this.pending;
  }

  /** Resolves when every adapter of the last scan has been read. */
  settled() {
    return this.work;
  }

  /** Adapters whose files are still exactly what they were when they were read. */
  list(): LocalLora[] {
    const found = new Map<string, LocalLora>();
    for (const entry of this.entries) {
      if (!this.unchanged(entry)) continue;
      const { sha256, path: file, family, kind, size, words = [], preview = null } = entry;
      const same = found.get(sha256);
      if (!same) found.set(sha256, { sha256, name: nameOf(file), path: file, family, kind, size, copies: [], words, preview: preview !== null, modified: statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0 });
      else {
        same.copies.push(file);
        if (same.words.length === 0) same.words = words;
        same.preview ||= preview !== null;
      }
    }
    return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  /** The picture of an adapter that is here, if it really is a picture. */
  preview(sha256: string) {
    for (const entry of this.entries) {
      if (entry.sha256 !== sha256 || !entry.preview || !this.unchanged(entry)) continue;
      const bytes = readSmall(entry.preview, MAX_PREVIEW);
      const image = bytes && inspectImage(bytes);
      if (image) return { bytes: new Uint8Array(bytes), mime: image.mime };
    }
    return null;
  }

  /** Takes over what a scan found. Reading the files happens in the background, once per file. */
  update(scanned: ScannedLora[]) {
    const scan = ++this.scans;
    this.pending = scanned.filter(({ path: file }) => !this.hashes.known(file)).length;
    const next = this.work.then(async () => {
      const queue = [...scanned];
      const read: Entry[] = [];
      await Promise.all(
        [0, 1].map(async () => {
          for (let each = queue.shift(); each; each = queue.shift()) {
            const fresh = !this.hashes.known(each.path);
            try {
              read.push({ ...each, sha256: await this.hashes.of(each.path), kept: false });
            } catch {
              // It went away.
            }
            if (fresh && scan === this.scans) this.pending = Math.max(0, this.pending - 1);
          }
        }),
      );
      const now = new Map(read.map((entry) => [entry.path, entry]));
      // A file that was replaced by another adapter is described by what it is now.
      const kept = this.entries.filter((entry) => entry.kept).map((entry) => ({ ...entry, ...details(entry.path), ...now.get(entry.path), kept: true }));
      const paths = new Set(kept.map((entry) => entry.path));
      read.sort((a, b) => (a.path < b.path ? -1 : 1)); // so the same copy is shown every time
      this.write([...kept, ...read.filter((entry) => !paths.has(entry.path))]);
      if (scan === this.scans) this.pending = 0;
    });
    this.work = next.catch(() => undefined);
    return next;
  }

  /** Adds one file for good. Checks its structure again. */
  async add(chosen: string) {
    const file = realpathSync(chosen);
    const { family, kind, size } = inspectAdapter(file);
    const sha256 = await this.hashes.of(file);
    this.write([...this.entries.filter((entry) => entry.path !== file), { path: file, family, kind, size, ...details(file), sha256, kept: true }]);
    return sha256;
  }

  /** The files for a list of adapters, or an explanation of what is missing or doesn't fit. */
  resolve(applied: readonly AppliedLora[], family: Family): { lora: AppliedLora; file: string }[] {
    if (applied.length > LORA_LIMITS.count) throw new ModelError(`Use at most ${LORA_LIMITS.count} LoRAs at a time.`);
    if (new Set(applied.map(({ sha256 }) => sha256)).size < applied.length) throw new ModelError("The same LoRA file is in the list twice. Remove one of them.");
    const missing: string[] = [];
    const chosen = applied.flatMap((lora) => {
      const entry = this.entries.find((each) => each.sha256 === lora.sha256 && this.unchanged(each));
      if (!entry) {
        missing.push(describeLora(lora));
        return [];
      }
      if (entry.family !== family) throw new ModelError(`${lora.name} is a LoRA for ${FAMILY_LABEL[entry.family]}, and the chosen model is ${FAMILY_LABEL[family]}. Remove it, or choose another model.`);
      return [{ lora, file: entry.path }];
    });
    if (missing.length > 0) throw new ModelError(`Missing on this computer: ${missing.join(", ")}. Put the file back and scan again, or remove it from this image.`);
    return chosen;
  }

  private unchanged({ path: file, sha256 }: Entry) {
    try {
      return this.hashes.peek(file) === sha256;
    } catch {
      return false;
    }
  }

  private write(next: Entry[]) {
    writeFileSync(`${this.file}.tmp`, JSON.stringify(next, null, 2), { mode: 0o600, flush: true });
    renameSync(`${this.file}.tmp`, this.file);
    this.entries = next;
  }
}

export const describeLora = ({ name, versionName, sha256 }: AppliedLora) => `${name}${versionName ? ` ${versionName}` : ""} (SHA-256 ${sha256.slice(0, 12)})`;
