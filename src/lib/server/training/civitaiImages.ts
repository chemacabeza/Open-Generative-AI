import type { FoundModel } from "../../training";
import { isUsername, SERVICE } from "../civitai/civitai";
import { HubError, Remote } from "../hub/remote";
import { inspectImage } from "../image";
import { datasetName } from "./store";

const LEVELS = 1 | 2 | 4; // Civitai's PG, PG-13 and R. Explicit pictures aren't needed to learn a likeness.
const MAX_BYTES = 60e6;
const MAX_PAGES = 100;

export interface SourceImage {
  id: number;
  url: string;
  versionId: number;
}

export interface SourceModel extends FoundModel {
  sources: SourceImage[];
}

type Raw = Record<string, unknown>;
const object = (value: unknown): Raw => (typeof value === "object" && value !== null ? (value as Raw) : {});
const list = (value: unknown) => (Array.isArray(value) ? value.map(object) : []);
const text = (value: unknown, length: number) => (typeof value === "string" ? value.replace(/<[^>]*>/g, " ").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim().slice(0, length) : "");

/** Finds a creator's LoRAs and their example pictures. It only reads what is public, without a key. */
export class CivitaiImages {
  private readonly remote: Remote;

  constructor(base?: string) {
    this.remote = new Remote(SERVICE, null, base);
  }

  async discover(creator: string, onPage: (found: number) => void): Promise<SourceModel[]> {
    if (!isUsername(creator)) throw new HubError("Enter the name of a Civitai account.");
    const raw: Raw[] = [];
    const seen = new Set<string>();
    for (let cursor: string | null = null, page = 0; page < MAX_PAGES; page++) {
      const answer = object(await this.ask("/api/v1/models", { username: creator, types: "LORA", sort: "Most Downloaded", limit: "20", nsfw: "true", ...(cursor && { cursor }) }));
      raw.push(...list(answer.items).filter((item) => String(object(item.creator).username).toLowerCase() === creator.toLowerCase()));
      onPage(raw.length);
      const next = object(answer.metadata).nextCursor;
      if (next === undefined || next === null || seen.has(String(next))) break;
      seen.add((cursor = String(next)));
    }
    const names = raw.map(({ name }) => datasetName(text(name, 60)));
    return raw.flatMap((item, at) => {
      const id = Number(item.id);
      if (!Number.isSafeInteger(id) || id <= 0) return [];
      const description = text(item.description, 2000);
      const versions = list(item.modelVersions);
      const sources = versions.flatMap((version) => list(version.images).filter((image) => image.type === "image" && image.minor !== true && image.poi !== true && (Number(image.nsfwLevel ?? 1) & ~LEVELS) === 0).map((image) => ({ id: imageId(image), url: String(image.url), versionId: Number(version.id) }))).filter(({ id }) => id > 0);
      return [{
        id,
        name: text(item.name, 60),
        // Two characters can have the same name. They never share a folder.
        dataset: names.filter((name) => name === names[at]).length > 1 ? `${names[at]}-${id}` : names[at],
        url: `https://civitai.com/models/${id}`,
        description: description.slice(0, 400),
        versions: versions.map((version) => ({ id: Number(version.id), name: text(version.name, 60), baseModel: text(version.baseModel, 40), words: (Array.isArray(version.trainedWords) ? version.trainedWords : []).map((word) => text(word, 100)).filter(Boolean), images: list(version.images).length })),
        images: sources.length,
        subject: /\b(woman|female|she)\b/i.test(description) ? "woman" : /\b(man|male|he)\b/i.test(description) ? "man" : "person",
        blocked: refusal(item, description, sources.length),
        imported: false,
        sources,
      }];
    });
  }

  /** The IDs of the pictures under this version that the creator posted. Other people's posts aren't theirs to use. */
  async ownedBy(creator: string, versionId: number): Promise<Set<number>> {
    const owned = new Set<number>();
    for (let cursor: string | null = null, page = 0; page < MAX_PAGES; page++) {
      const answer = object(await this.ask("/api/v1/images", { modelVersionId: String(versionId), username: creator, limit: "200", nsfw: "X", ...(cursor && { cursor }) }));
      for (const image of list(answer.items)) if (String(image.username).toLowerCase() === creator.toLowerCase()) owned.add(Number(image.id));
      const next = object(answer.metadata).nextCursor;
      if (next === undefined || next === null || String(next) === cursor) break;
      cursor = String(next);
    }
    return owned;
  }

  async download({ url }: SourceImage): Promise<{ bytes: Buffer; ext: string }> {
    const address = new URL(url);
    if (address.origin !== this.remote.base.origin && address.origin !== "https://image.civitai.com") throw new HubError("A picture has an unexpected address, so it wasn't downloaded.", 502);
    const response = await this.patient(() => this.remote.request(address, { slow: true, signal: AbortSignal.timeout(5 * 60_000) }));
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      if ((size += chunk.length) > MAX_BYTES) throw new HubError("A picture is larger than 60 MB, so it was left out.");
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks);
    const info = inspectImage(bytes);
    if (!info) throw new HubError("What arrived isn't a complete picture.", 502, true);
    return { bytes, ext: info.ext };
  }

  private async ask(path: string, query: Record<string, string>) {
    const url = new URL(path, this.remote.base);
    url.search = new URLSearchParams(query).toString();
    return (await this.patient(() => this.remote.json(url))).body;
  }

  /** Tries again when Civitai is busy, as long as it asks for. */
  private async patient<T>(work: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await work();
      } catch (error) {
        if (!(error instanceof HubError) || !error.temporary || attempt >= 3 || error.retryAfterMs > 60_000) throw error;
        await new Promise((resolve) => setTimeout(resolve, Math.max(1000 * 2 ** attempt, error.retryAfterMs)));
      }
    }
  }
}

/** The number at the end of the address is the same as the ID, and older answers have only that. */
const imageId = (image: Raw) => Number(image.id ?? /\/(\d+)\.\w+$/.exec(String(image.url))?.[1] ?? 0);

function refusal(item: Raw, description: string, images: number): string | null {
  const age = /\b(\d{1,2})[ -]years?[ -]old/i.exec(description)?.[1];
  if (item.minor === true || (age && Number(age) < 18)) return "It is marked as showing a minor, so it can't be used here.";
  if (item.poi === true) return "Civitai marks it as a real person. Import pictures yourself, and only with that person's consent.";
  if (images === 0) return "It has no pictures that can be used.";
  return null;
}
