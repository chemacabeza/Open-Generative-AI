import { createHash, randomUUID } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import path from "node:path";
import type { MediaType } from "../cloud/tools";
import { ValidationError } from "./validation";
import { inspectImage } from "./image";
import { inspectMedia, type MediaInfo } from "./media";

const FILE = /^([0-9a-f-]{36})\.(png|jpg|webp|mp4|mov|webm|m4a|wav|ogg|flac|mp3)$/;
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const UNUSED_MS = 24 * 60 * 60_000;
export const MAX_UPLOAD: Record<MediaType, number> = { image: 30e6, audio: 60e6, video: 300e6 };

export interface Upload extends MediaInfo {
  id: string;
  size: number;
  path: string;
}

/** Files the user chose as input for an image, video or sound. They stay on this computer until a cloud model is asked to use them. */
export class Uploads {
  private readonly dir: string;

  /** A library that is only read isn't given a folder. */
  constructor(dataDir: string, create = true) {
    this.dir = path.join(dataDir, "uploads");
    if (create) mkdirSync(this.dir, { recursive: true, mode: 0o700 });
  }

  async save(body: ReadableStream<Uint8Array> | null): Promise<Upload> {
    if (!body) throw new ValidationError("Choose a file first.");
    const id = randomUUID();
    const part = path.join(this.dir, `.${id}.part`);
    const file = await open(part, "wx", 0o600);
    let size = 0;
    try {
      for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
        size += chunk.length;
        if (size > MAX_UPLOAD.video) throw new ValidationError("That file is too large.");
        await file.writeFile(chunk);
      }
      await file.close();
      const info = look(part, size);
      if (!info) throw new ValidationError("That file isn't a picture, video or sound this app can use. Try PNG, JPEG, WebP, MP4, MOV, WebM, MP3, WAV, OGG or FLAC.");
      if (size > MAX_UPLOAD[info.type]) throw new ValidationError(`Choose ${info.type === "audio" ? "a sound" : `a ${info.type === "image" ? "picture" : "video"}`} smaller than ${MAX_UPLOAD[info.type] / 1e6} MB.`);
      const target = path.join(this.dir, `${id}.${info.ext}`);
      renameSync(part, target);
      return { id, size, path: target, ...info };
    } catch (error) {
      await file.close().catch(() => undefined);
      rmSync(part, { force: true });
      throw error;
    }
  }

  /** Keeps a picture that is on this computer already. The same content is there once, under the same ID. */
  keep(bytes: Buffer): Upload {
    const info = inspectImage(bytes);
    if (!info) throw new ValidationError("That picture can't be read.");
    const id = createHash("sha256").update(bytes).digest("hex").replace(/^(.{8})(.{4})(.{3})(.{3})(.{12}).*$/, "$1-$2-8$3-8$4-$5"); // a UUID of the kind that may say anything
    const target = path.join(this.dir, `${id}.${info.ext}`);
    if (existsSync(target)) utimesSync(target, new Date(), new Date()); // it is about to be used again
    else {
      const part = path.join(this.dir, `.${randomUUID()}.part`);
      try {
        writeFileSync(part, bytes, { flag: "wx", mode: 0o600, flush: true });
        renameSync(part, target);
      } finally {
        rmSync(part, { force: true });
      }
    }
    return { id, size: bytes.length, path: target, type: "image", ...info };
  }

  /** Only IDs that `save` and `keep` made are accepted, so a request can never name another file. */
  find(id: unknown): Upload | null {
    if (typeof id !== "string" || !ID.test(id) || !existsSync(this.dir)) return null;
    const name = readdirSync(this.dir).find((each) => FILE.exec(each)?.[1] === id);
    if (!name) return null;
    const file = path.join(this.dir, name);
    const { size } = statSync(file);
    const info = look(file, size);
    return info && { id, size, path: file, ...info };
  }

  /** Deletes files that no history entry names, once they have had time to be used. */
  prune(used: ReadonlySet<string>, now: number, wait = UNUSED_MS) {
    for (const name of readdirSync(this.dir)) {
      const id = FILE.exec(name)?.[1];
      const file = path.join(this.dir, name);
      if ((id ? !used.has(id) : name.endsWith(".part")) && now - statSync(file).mtimeMs > wait) rmSync(file, { force: true });
    }
  }

  remove(id: string) {
    const found = this.find(id);
    if (found && existsSync(found.path)) rmSync(found.path, { force: true });
  }
}

/** Pictures are read whole, to see that they are complete. The start is enough for the rest. */
function look(file: string, size: number): MediaInfo | null {
  const fd = openSync(file, "r");
  const start = Buffer.alloc(Math.min(size, 4096));
  try {
    readSync(fd, start, 0, start.length, 0);
  } finally {
    closeSync(fd);
  }
  const quick = inspectMedia(start);
  if (quick && quick.type !== "image") return quick;
  if (size > MAX_UPLOAD.image) return null;
  const whole = inspectImage(readFileSync(file));
  return whole && { type: "image", ...whole };
}
