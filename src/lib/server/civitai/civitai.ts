import type { CivitaiFile, CivitaiModel, CivitaiVersion, Family } from "../../models";
import { HubError, Remote, type RequestOptions, type Service } from "../hub/remote";

export const SERVICE: Service = {
  name: "Civitai",
  home: "https://civitai.com",
  // Civitai keeps files on its own hosts and in its own Cloudflare R2 buckets.
  trusts: ({ hostname }) => /(^|\.)civitai\.com$/.test(hostname) || /^civitai-[a-z0-9-]+\.[0-9a-f]{32}\.r2\.cloudflarestorage\.com$/.test(hostname),
  denied: "Civitai doesn't allow this download. Check your API key under My Civitai LoRAs, and whether the model's page asks for something first.",
  signIn: ({ pathname }) => pathname === "/login" || pathname.startsWith("/login/"),
};
const PAGE = 20;
const MAX_PAGES = 200;
const USERNAME = /^[\w.-]{1,60}$/;

export const isUsername = (value: unknown): value is string => typeof value === "string" && USERNAME.test(value);
const isId = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;

/** Reads a model number or a civitai.com or civitai.red model address. */
export function parseModelUrl(text: string): { modelId: number; versionId: number | null } | null {
  const plain = text.trim();
  if (/^\d{1,12}$/.test(plain)) return { modelId: Number(plain), versionId: null };
  let url: URL;
  try {
    url = new URL(/^https?:/i.test(plain) ? plain : `https://${plain}`);
  } catch {
    return null;
  }
  const id = /^\/models\/(\d{1,12})(\/|$)/.exec(url.pathname)?.[1];
  if (!/^(www\.)?civitai\.(com|red)$/i.test(url.hostname) || !id) return null;
  const version = url.searchParams.get("modelVersionId");
  return { modelId: Number(id), versionId: version && /^\d{1,12}$/.test(version) ? Number(version) : null };
}

/** A hint until the file itself is here. Names come from Civitai's list of base models. */
export function familyOf(baseModel: string): Family | null {
  if (/^(sdxl|pony$|illustrious|noobai)/i.test(baseModel)) return "sdxl";
  if (/^sd 1\./i.test(baseModel)) return "sd1";
  if (/^flux\.1 (s|d)$/i.test(baseModel)) return "flux";
  return null;
}

/** Reads public data from Civitai's documented API. The key is only used for downloads. */
export class Civitai {
  private remote: Remote;
  /** Civitai no longer accepts the key. */
  refused = false;
  /** Without the key, so that public answers are the same for everyone. */
  private readonly open: Remote;

  constructor(key: string | null = null, base?: string) {
    this.remote = new Remote(SERVICE, key, base);
    this.open = new Remote(SERVICE, null, base);
  }

  use(key: string | null) {
    this.remote = new Remote(SERVICE, key, this.open.base.origin);
    this.refused = false;
  }

  /** Asks Civitai whose key this is, which changes nothing there. Throws if it isn't accepted or can't be checked. */
  async check(key: string) {
    const remote = new Remote(SERVICE, key, this.open.base.origin);
    try {
      await remote.json(new URL("/api/v1/me", remote.base));
    } catch (error) {
      if (error instanceof HubError && error.httpStatus === 403) throw new HubError("Civitai didn't accept this key. Copy it again, or create a new one.", 403);
      throw error;
    }
  }

  /** Notices a saved key that stopped working. Being offline says nothing about it. */
  async recheck(key: string) {
    const { remote } = this;
    const refused = await this.check(key).then(
      () => false,
      (error: unknown) => (error instanceof HubError && error.httpStatus === 403 ? true : this.refused),
    );
    if (remote === this.remote) this.refused = refused;
  }

  get hasKey() {
    return this.remote.hasToken;
  }

  /** One page of a creator's LoRAs, most downloaded first. */
  private async page(creator: string, cursor: string | null) {
    const url = new URL("/api/v1/models", this.open.base);
    url.search = new URLSearchParams({ username: creator, types: "LORA", sort: "Most Downloaded", limit: String(PAGE), nsfw: "true", ...(cursor && { cursor }) }).toString();
    const { body } = await this.open.json(url);
    const { items, metadata } = (body ?? {}) as { items?: unknown; metadata?: { nextCursor?: unknown } };
    if (!Array.isArray(items)) throw this.open.unexpected();
    const next = metadata?.nextCursor;
    return { items, next: typeof next === "string" || typeof next === "number" ? String(next) : null };
  }

  /** Follows every page. `onPage` gets what was found so far, so a failure in the middle loses nothing. */
  async published(creator: string, onPage: (models: CivitaiModel[]) => void, pause: (ms: number) => Promise<unknown> = (ms) => new Promise((resolve) => setTimeout(resolve, ms))) {
    const seen = new Set<string>();
    let cursor: string | null = null;
    do {
      let page;
      for (let attempt = 0; !page; attempt++) {
        try {
          page = await this.page(creator, cursor);
        } catch (error) {
          if (!(error instanceof HubError) || !error.temporary || attempt >= 2 || error.retryAfterMs > 30_000) throw error;
          await pause(Math.max(1000 * 2 ** attempt, error.retryAfterMs));
        }
      }
      onPage(page.items.flatMap((raw) => toModel(raw) ?? []).filter(({ author }) => author.toLowerCase() === creator.toLowerCase()));
      cursor = page.next;
      if (cursor !== null && (seen.has(cursor) || seen.size >= MAX_PAGES)) throw this.open.unexpected();
      if (cursor !== null) seen.add(cursor);
    } while (cursor !== null);
  }

  async model(id: number): Promise<CivitaiModel> {
    const { body } = await this.open.json(new URL(`/api/v1/models/${id}`, this.open.base));
    if ((body as { type?: unknown } | null)?.type !== "LORA") throw new HubError("That Civitai model isn't a LoRA.");
    const model = toModel(body);
    if (!model || model.id !== id) throw this.open.unexpected();
    return model;
  }

  /** Asks for one exact file. The key goes in a header, and only to Civitai itself. */
  file({ versionId, fileId }: { versionId: number; fileId: number }, options: RequestOptions) {
    if (!isId(versionId) || !isId(fileId)) throw new HubError("That isn't a valid Civitai file.");
    if (!this.hasKey) throw new HubError("Civitai only allows downloads with an API key. Add it under My Civitai LoRAs, then retry.", 403);
    return this.remote.request(new URL(`/api/download/models/${versionId}?fileId=${fileId}`, this.remote.base), { ...options, slow: true });
  }
}

type Raw = Record<string, unknown>;
const object = (value: unknown): Raw => (typeof value === "object" && value !== null ? (value as Raw) : {});
const text = (value: unknown, length = 200) => (typeof value === "string" ? value.replace(/[\0-\x1f\x7f]/g, " ").trim().slice(0, length) : "");
const list = (value: unknown): Raw[] => (Array.isArray(value) ? value.map(object) : []);

/** Null for anything that isn't a LoRA from a named creator. */
function toModel(value: unknown): CivitaiModel | null {
  const raw = object(value);
  const author = text(object(raw.creator).username);
  if (!isId(raw.id) || raw.type !== "LORA" || !author) return null;
  const locked = raw.mode === "TakenDown" ? "Civitai took this model down." : raw.mode === "Archived" ? "Its creator archived this model, so its files aren't available." : null;
  const versions = list(raw.modelVersions).flatMap((version) => toVersion(version, locked) ?? []);
  const downloads = object(raw.stats).downloadCount;
  return {
    id: raw.id,
    name: text(raw.name) || `Model ${raw.id}`,
    author,
    url: `${SERVICE.home}/models/${raw.id}`,
    downloads: typeof downloads === "number" ? downloads : 0,
    license: license(raw),
    versions,
    checkedAt: Date.now(),
    listed: true,
    pinned: null,
    problem: locked ?? (versions.length === 0 ? "Civitai lists no published version." : null),
  };
}

function toVersion(raw: Raw, locked: string | null): CivitaiVersion | null {
  if (!isId(raw.id)) return null;
  const files = list(raw.files).flatMap((file) => toFile(file) ?? []);
  const early = typeof raw.earlyAccessEndsAt === "string" && Date.parse(raw.earlyAccessEndsAt) > Date.now();
  const problem =
    locked ??
    (raw.availability === "EarlyAccess" || early
      ? "This version is in early access, which can cost Buzz, so it isn't installed from here."
      : typeof raw.usageControl === "string" && raw.usageControl !== "Download"
        ? "Its creator only allows using this version on Civitai."
        : files.length === 0
          ? "Civitai lists no adapter file for this version."
          : null);
  const baseModel = text(raw.baseModel);
  return {
    id: raw.id,
    name: text(raw.name) || `Version ${raw.id}`,
    baseModel,
    family: familyOf(baseModel),
    words: (Array.isArray(raw.trainedWords) ? raw.trainedWords : []).map((word) => text(word)).filter(Boolean),
    publishedAt: text(raw.publishedAt) || null,
    files,
    problem,
  };
}

/** Leaves out training data, previews and everything else that isn't the adapter. */
function toFile(raw: Raw): CivitaiFile | null {
  if (!isId(raw.id) || raw.type !== "Model") return null;
  const name = text(raw.name);
  const sha256 = text(object(raw.hashes).SHA256).toLowerCase();
  const size = typeof raw.sizeKB === "number" && raw.sizeKB > 0 ? Math.round(raw.sizeKB * 1024) : 0;
  const hash = /^[0-9a-f]{64}$/.test(sha256) ? sha256 : null;
  const problem =
    !/\.safetensors$/i.test(name) || object(raw.metadata).format !== "SafeTensor"
      ? "Only .safetensors files are installed. Older formats can contain programs."
      : !hash || !size
        ? "Civitai doesn't state this file's size and SHA-256, so it can't be verified."
        : raw.virusScanResult === "Danger" || raw.pickleScanResult === "Danger"
          ? "Civitai's scan flagged this file."
          : null;
  return { id: raw.id, name, size, sha256: hash, problem };
}

/** Civitai has no license names, only these permissions. */
function license(raw: Raw) {
  const commercial = (Array.isArray(raw.allowCommercialUse) ? raw.allowCommercialUse.map((each) => text(each)) : text(raw.allowCommercialUse).replace(/[{}]/g, "").split(",")).filter((each) => each && each !== "None");
  return [
    raw.allowNoCredit === true ? "credit not required" : "credit the creator",
    commercial.length > 0 ? `commercial use: ${commercial.join(", ")}` : "no commercial use",
    raw.allowDerivatives === true ? "merges allowed" : "no merges",
    raw.allowDifferentLicense === true ? "other license allowed on merges" : "merges keep these terms",
  ].join("; ");
}
