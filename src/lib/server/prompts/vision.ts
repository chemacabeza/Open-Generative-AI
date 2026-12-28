import http from "node:http";
import { readFile } from "node:fs/promises";
import { QUESTION, readAnalysis, SCHEMA, type Analysis } from "../../prompts";
import { KnownError } from "../errors";

/** A photograph in full size takes eight times as long to read, and shows the model nothing more. */
async function smaller(file: string, side: number): Promise<Buffer> {
  try {
    const { default: sharp } = await import("sharp");
    return await sharp(file).rotate().resize(side, side, { fit: "inside", withoutEnlargement: true }).flatten({ background: "#ffffff" }).jpeg({ quality: 88 }).toBuffer();
  } catch {
    return readFile(file); // it still works, only slower
  }
}

/** Nobody answers, so the picture isn't to blame and isn't counted as failed. */
export class VisionGone extends KnownError {}
/** The graphics card has too little memory left. The picture isn't to blame, and the processor can read it. */
export class VisionFull extends Error {}
/** The request was given up on purpose. */
export class VisionStopped extends Error {}

interface Tag {
  name: string;
  size: number;
  /** How much of it is on the graphics card, once it is loaded. */
  size_vram?: number;
  remote_host?: string;
  remote_model?: string;
}

const PATIENCE_MS = 15 * 60_000;
const CONTEXT = 4096;
const SIDE = 768;
/** The graphics card has time for small things such as earrings. */
const LARGE_SIDE = 1152;
/** Models that come with a small helper load it as well. On a card with 16 GB, there is no room for both. */
const ON_CARD = { draft_num_predict: 0 };
/** Below this share on the graphics card, a model works at the pace of the processor. */
const MOSTLY = 0.8;
const FULL = /out of memory|cudamalloc|failed to allocate|resource limitations|unable to allocate/i;

/**
 * A vision model that runs in Ollama on this computer. Pictures never leave it: models that Ollama would pass on to
 * another computer are refused, and the address can only be a local one.
 */
export class Vision {
  private readonly at: http.RequestOptions | null;

  /** A socket file, or an http address on this computer. "off" turns it off. */
  constructor(address: string) {
    const url = /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d{2,5}$/.exec(address) && new URL(address);
    this.at = address.startsWith("/") ? { socketPath: address } : url ? { host: url.hostname.replace(/^\[|\]$/g, ""), port: url.port } : null;
  }

  private ask<T>(method: string, path: string, body?: object, signal?: AbortSignal, patience = 10_000): Promise<T> {
    const { at } = this;
    if (!at) return Promise.reject(new VisionGone("Reading pictures is turned off."));
    return new Promise((resolve, reject) => {
      const text = body && JSON.stringify(body);
      const request = http.request({ ...at, method, path, signal, headers: { host: "localhost", ...(text && { "content-type": "application/json", "content-length": Buffer.byteLength(text) }) } }, (response) => {
        const parts: Buffer[] = [];
        response.on("data", (part: Buffer) => parts.push(part));
        response.on("error", reject);
        response.on("end", () => {
          let answer: (T & { error?: string }) | null = null;
          try {
            answer = JSON.parse(Buffer.concat(parts).toString("utf8")) as T & { error?: string };
          } catch { /* told below */ }
          if (response.statusCode === 200 && answer) resolve(answer);
          else if (response.statusCode === 502 || response.statusCode === 503) reject(new VisionGone("Ollama isn’t answering."));
          else reject(new Error((answer?.error ?? `Ollama answered with error ${response.statusCode}`).slice(0, 300)));
        });
      });
      request.setTimeout(patience, () => request.destroy(new Error("The vision model took too long.")));
      request.on("error", (error: NodeJS.ErrnoException) => {
        if (signal?.aborted) reject(new VisionStopped());
        else if (error.code && ["ECONNREFUSED", "ENOENT", "ECONNRESET", "EACCES", "EPIPE", "ENOTSOCK"].includes(error.code)) reject(new VisionGone("Ollama isn’t running on this computer."));
        else reject(error);
      });
      request.end(text);
    });
  }

  /** The vision model to use: the wanted one if it is here, or else the first that can see and write. */
  async model(wanted?: string): Promise<{ name: string; size: number } | null> {
    const { models } = await this.ask<{ models?: Tag[] }>("GET", "/api/tags");
    const local = (models ?? []).filter(({ name, remote_host, remote_model }) => !remote_host && !remote_model && !/[:-]cloud$/i.test(name));
    for (const { name, size } of local.toSorted((a, b) => Number(b.name === wanted) - Number(a.name === wanted))) {
      const known = await this.ask<{ capabilities?: string[]; remote_host?: string }>("POST", "/api/show", { model: name }).catch((error: unknown) => {
        if (error instanceof VisionGone) throw error;
        return null;
      });
      if (known && !known.remote_host && known.capabilities?.includes("vision") && known.capabilities.includes("completion")) return { name, size };
    }
    return null;
  }

  /** Ollama leaves a model where it is, even if the processor was only meant for the last picture. */
  private async move(model: string) {
    const { models } = await this.ask<{ models?: Tag[] }>("GET", "/api/ps");
    const here = models?.find(({ name }) => name === model);
    if (here && (here.size_vram ?? 0) < here.size * MOSTLY) await this.unload(model);
  }

  /** Whether a model is in memory already. */
  async loaded(model: string): Promise<boolean> {
    const { models } = await this.ask<{ models?: Tag[] }>("GET", "/api/ps");
    return (models ?? []).some(({ name }) => name === model);
  }

  async look(file: string, model: string, { gpu, threads, signal, again = 0 }: { gpu: boolean; threads: number; signal: AbortSignal; /** Earlier tries that gave nothing. The same question would only get the same answer. */ again?: number }): Promise<Analysis> {
    if (gpu) await this.move(model);
    const image = (await smaller(file, gpu ? LARGE_SIDE : SIDE)).toString("base64");
    const answer = await this.ask<{ message?: { content?: string } }>("POST", "/api/chat", {
      model, stream: false, think: false, format: SCHEMA, keep_alive: "3m",
      options: { temperature: again > 0 ? 0.4 : 0, seed: again, num_ctx: CONTEXT, num_predict: 700, ...(gpu ? ON_CARD : { num_gpu: 0, num_thread: threads }) },
      messages: [{ role: "user", content: QUESTION, images: [image] }],
    }, signal, PATIENCE_MS).catch((error: unknown) => {
      if (gpu && error instanceof Error && FULL.test(error.message)) throw new VisionFull();
      throw error;
    });
    let said: unknown = null;
    try {
      said = JSON.parse(answer.message?.content ?? "");
    } catch { /* told below */ }
    const analysis = readAnalysis(said);
    if (!analysis) throw new Error("The vision model’s answer couldn’t be used.");
    return analysis;
  }

  /** Gives the memory back at once. */
  async unload(model: string): Promise<void> {
    await this.ask("POST", "/api/chat", { model, messages: [], keep_alive: 0 }).catch(() => undefined);
  }
}
