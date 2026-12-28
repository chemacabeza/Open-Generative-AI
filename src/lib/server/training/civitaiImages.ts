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

/** A published LoRA with what is needed to show it and to recognize its files. */
export interface ProfileModel {
  id: number;
  name: string;
  /** The folder name that no other model of the same creator has. */
  slug: string;
  url: string;
  description: string;
  subject: string;
  strength: number | null;
  blocked: string | null;
  versions: { id: number; name: string; baseModel: string; words: string[]; publishedAt: string | null; files: { name: string; sha256: string; weights: string | null }[]; images: PostedImage[] }[];
}

export interface PostedImage extends SourceImage {
  width: number;
  height: number;
  prompt: string | null;
  negative: string | null;
  details: [string, string][];
  createdAt: string | null;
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

  /** All LoRAs of a creator, as Civitai describes them. */
  private async published(creator: string, onPage: (found: number) => void): Promise<Raw[]> {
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
    return raw;
  }

  async profile(creator: string, onPage: (found: number) => void): Promise<ProfileModel[]> {
    return profiles(await this.published(creator, onPage));
  }

  /** One model, whoever made it. */
  async one(id: number): Promise<{ creator: string; model: ProfileModel } | null> {
    const raw = object(await this.ask(`/api/v1/models/${id}`, {}));
    const [model] = raw.type === "LORA" ? profiles([raw]) : [];
    return model ? { creator: text(object(raw.creator).username, 60), model } : null;
  }

  /** The page of exactly this file. Null when Civitai doesn't know it. */
  async modelOf(sha256: string): Promise<number | null> {
    try {
      const id = Number(object(await this.ask(`/api/v1/model-versions/by-hash/${sha256}`, {})).modelId);
      return Number.isSafeInteger(id) && id > 0 ? id : null;
    } catch (error) {
      if (error instanceof HubError && error.httpStatus === 404) return null;
      throw error;
    }
  }

  /** The pictures that the creator posted for one version, with the prompts that Civitai has. Other people's posts are left out. */
  async posts(creator: string, versionId: number): Promise<PostedImage[]> {
    const all = await this.gallery(creator, versionId, { withMeta: "true" });
    return all.filter(usable).map((image) => posted(image, versionId)).filter((image) => image !== null);
  }

  async discover(creator: string, onPage: (found: number) => void): Promise<SourceModel[]> {
    const raw = await this.published(creator, onPage);
    const names = raw.map(({ name }) => datasetName(text(name, 60)));
    return raw.flatMap((item, at) => {
      const id = Number(item.id);
      if (!Number.isSafeInteger(id) || id <= 0) return [];
      const description = text(item.description, 2000);
      const versions = list(item.modelVersions);
      const sources = versions.flatMap((version) => list(version.images).filter(usable).map((image) => ({ id: imageId(image), url: String(image.url), versionId: Number(version.id) }))).filter(({ id }) => id > 0);
      return [{
        id,
        name: text(item.name, 60),
        // Two characters can have the same name. They never share a folder.
        dataset: names.filter((name) => name === names[at]).length > 1 ? `${names[at]}-${id}` : names[at],
        url: `https://civitai.com/models/${id}`,
        description: description.slice(0, 400),
        versions: versions.map((version) => ({ id: Number(version.id), name: text(version.name, 60), baseModel: text(version.baseModel, 40), words: wordsOf(version), images: list(version.images).length })),
        images: sources.length,
        subject: subjectOf(description),
        blocked: refusal(item, description, sources.length),
        imported: false,
        sources,
      }];
    });
  }

  /** The IDs of the pictures under this version that the creator posted. Other people's posts aren't theirs to use. */
  async ownedBy(creator: string, versionId: number): Promise<Set<number>> {
    return new Set((await this.gallery(creator, versionId)).map(({ id }) => Number(id)));
  }

  private async gallery(creator: string, versionId: number, more: Record<string, string> = {}): Promise<Raw[]> {
    const found: Raw[] = [];
    for (let cursor: string | null = null, page = 0; page < MAX_PAGES; page++) {
      const answer = object(await this.ask("/api/v1/images", { modelVersionId: String(versionId), username: creator, limit: "200", nsfw: "X", ...more, ...(cursor && { cursor }) }));
      found.push(...list(answer.items).filter(({ username }) => String(username).toLowerCase() === creator.toLowerCase()));
      const next = object(answer.metadata).nextCursor;
      if (next === undefined || next === null || String(next) === cursor) break;
      cursor = String(next);
    }
    return found;
  }

  /** The same picture as WebP, which is a fifth of the size. Civitai makes it. */
  smaller(image: PostedImage): SourceImage {
    return { ...image, url: image.url.replace(/\/original=true\/([^/]+)\.\w+$/, `/width=${Math.min(image.width || 1856, 2048)},optimized=true/$1.webp`) };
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
        if (!(error instanceof HubError) || !error.temporary || attempt >= 5 || error.retryAfterMs > 60_000) throw error;
        await new Promise((resolve) => setTimeout(resolve, Math.max(1000 * 2 ** attempt, error.retryAfterMs)));
      }
    }
  }
}

function profiles(raw: Raw[]): ProfileModel[] {
  const names = raw.map(({ name }) => datasetName(text(name, 60)));
  return raw.flatMap((item, at) => {
    const id = Number(item.id);
    if (!Number.isSafeInteger(id) || id <= 0) return [];
    const versions = list(item.modelVersions).filter((version) => Number.isSafeInteger(version.id));
    const description = [item.description, ...versions.map((version) => version.description)].map((each) => text(each, 4000)).filter(Boolean).join("\n");
    return [{
      id,
      name: text(item.name, 60) || `Model ${id}`,
      slug: names.filter((name) => name === names[at]).length > 1 ? `${names[at]}-${id}` : names[at],
      url: `https://civitai.com/models/${id}`,
      description: description.slice(0, 2000),
      subject: subjectOf(description),
      strength: recommended(description),
      blocked: refusal(item, description, 1),
      versions: versions.map((version) => ({
        id: Number(version.id),
        name: text(version.name, 60),
        baseModel: text(version.baseModel, 40),
        words: wordsOf(version),
        publishedAt: text(version.publishedAt, 40) || null,
        files: list(version.files).filter((file) => file.type === "Model").flatMap((file) => {
          const { SHA256, AutoV3 } = object(file.hashes);
          const sha256 = text(SHA256, 64).toLowerCase();
          const weights = text(AutoV3, 64).toLowerCase();
          return /^[0-9a-f]{64}$/.test(sha256) ? [{ name: text(file.name, 200), sha256, weights: /^[0-9a-f]{12}$/.test(weights) ? weights : null }] : [];
        }),
        images: list(version.images).filter(usable).map((image) => posted(image, Number(version.id))).filter((image) => image !== null),
      })),
    }];
  });
}

/** Lists say 1, 2 or 4. Single pictures say it in words, with the number under another name. */
const usable = (image: Raw) => image.type === "image" && image.minor !== true && image.poi !== true && (Number(image.browsingLevel ?? image.nsfwLevel ?? 1) & ~LEVELS) === 0;
const wordsOf = ({ trainedWords }: Raw) => (Array.isArray(trainedWords) ? trainedWords : []).map((word) => text(word, 100)).filter(Boolean);
const subjectOf = (description: string) => (/\b(woman|female|she)\b/i.test(description) ? "woman" : /\b(man|male|he)\b/i.test(description) ? "man" : "person");

/** "Recommended strength: 0.7-0.9" gives 0.8. Civitai has no field for it in its public answers. */
export function recommended(description: string): number | null {
  const [, low, high] = /\b(?:(?:recommended|suggested|best|lora|model)\s+(?:lora\s+)?(?:strength|weight)\b|(?:strength|weight)\s*[:=])[^\d.\n]{0,24}([0-2](?:\.\d+)?)(?:\s*(?:-|–|to|and)\s*([0-2](?:\.\d+)?))?(?![\d%])/i.exec(description) ?? [];
  const value = high ? (Number(low) + Number(high)) / 2 : Number(low);
  return value >= 0.05 && value <= 2 ? Math.round(value * 20) / 20 : null;
}

const SETTINGS: [key: string, label: string][] = [["Model", "Model"], ["sampler", "Sampler"], ["steps", "Steps"], ["cfgScale", "Guidance"], ["seed", "Seed"], ["Size", "Size"], ["clipSkip", "Clip skip"], ["Denoising strength", "Denoising"]];

function posted(image: Raw, versionId: number): PostedImage | null {
  const id = imageId(image);
  if (!Number.isSafeInteger(id) || id <= 0 || typeof image.url !== "string") return null;
  const outer = object(image.meta);
  const meta = typeof outer.meta === "object" && outer.meta !== null ? object(outer.meta) : outer;
  const long = (value: unknown) => (typeof value === "string" && value.trim() ? value.replace(/[\0-\x08\x0b-\x1f\x7f]/g, " ").trim().slice(0, 10_000) : null);
  return {
    id,
    versionId,
    url: image.url,
    width: Number(image.width) || 0,
    height: Number(image.height) || 0,
    prompt: long(meta.prompt),
    negative: long(meta.negativePrompt),
    details: SETTINGS.flatMap(([key, label]) => (typeof meta[key] === "string" || typeof meta[key] === "number" ? [[label, String(meta[key]).slice(0, 200)] as [string, string]] : [])),
    createdAt: text(image.createdAt, 40) || null,
  };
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
