import type { Family, HubFile, HubPage, HubRepo } from "../../models";
import { isCommit, isSafePath, parseRepoId } from "../../hubLinks";
import { kindLabel } from "../../models";
import { classify, FLUX_PARTS, headerLength, MAX_HEADER, ModelError, parseHeader, type Description } from "../local/checkpoint";
import { HubError, readBytes, Remote, type RequestOptions, type Service } from "./remote";

export { HubError };

const HOME = "https://huggingface.co";
const SERVICE: Service = {
  name: "Hugging Face",
  home: HOME,
  trusts: ({ hostname }) => /(^|\.)(huggingface\.co|hf\.co)$/.test(hostname),
  denied: "Hugging Face doesn't allow access. The repository is private, needs approval, or doesn't exist. If it needs approval, request access in your browser, then connect your account in Model Library, under Hugging Face.",
};
const SHA256 = /^[0-9a-f]{64}$/;
const PAGE = 20;
const FIRST_BYTES = 512 * 1024; // holds the whole header of most checkpoints
const MAX_CHECKED = 40;
const CHECK_MS = 60_000;

/** Tags that the Hub puts on repositories of each family. */
const TAGS: Record<Family, string> = { sd1: "diffusers:StableDiffusionPipeline", sdxl: "diffusers:StableDiffusionXLPipeline", flux: "diffusers:FluxPipeline" };
const SORTS = { popular: "downloads", updated: "lastModified" } as const;

interface RawModel {
  id?: unknown;
  sha?: unknown;
  gated?: unknown;
  downloads?: unknown;
  likes?: unknown;
  lastModified?: unknown;
  tags?: unknown;
  cardData?: { license?: unknown; license_name?: unknown } | null;
  siblings?: { rfilename?: unknown; size?: unknown; lfs?: { sha256?: unknown } | null }[];
}

/** A repository without a look into its files. */
export interface RepoFacts extends Omit<HubRepo, "access" | "author" | "url"> {
  tags: string[];
}

const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const word = (value: unknown) => (typeof value === "string" ? value.slice(0, 100) : null);

/** Reads public data from the Hugging Face Hub. Nothing from it is ever run. */
export class Hub {
  private readonly remote: Remote;
  private readonly repos = new Map<string, { at: number; repo: HubRepo }>();

  /** Another base is only accepted on this computer, for tests. */
  constructor(token: string | null = null, base = HOME) {
    this.remote = new Remote(SERVICE, token, base);
  }

  get hasToken() {
    return this.remote.hasToken;
  }

  /** Another account may see other things, so nothing that was read before is kept. */
  use(token: string | null) {
    this.remote.use(token);
    this.repos.clear();
  }

  /** Whose token it is. Throws if Hugging Face doesn't accept it. */
  async account(token?: string): Promise<{ name: string }> {
    try {
      const { body } = await this.remote.json(new URL("/api/whoami-v2", this.remote.base), {}, token);
      const name = word((body as { name?: unknown } | null)?.name);
      if (!name) throw this.remote.unexpected();
      return { name };
    } catch (error) {
      if (error instanceof HubError && error.httpStatus === 403) throw new HubError("Hugging Face didn't accept this token. Check that you copied all of it, and that it wasn't revoked.", 422);
      throw error;
    }
  }

  async search({ query, family, sort, cursor, any = false, limit = PAGE }: { query: string; family: string | null; sort: string | null; cursor: string | null; any?: boolean; limit?: number }): Promise<HubPage> {
    const url = new URL("/api/models", this.remote.base);
    const tag = TAGS[family as Family];
    const filter = [...(any ? [] : ["text-to-image"]), ...(tag ? [tag] : [])].join(",");
    if (filter) url.searchParams.set("filter", filter);
    if (query.trim()) url.searchParams.set("search", query.trim().slice(0, 100));
    url.searchParams.set("sort", SORTS[sort as keyof typeof SORTS] ?? SORTS.popular);
    url.searchParams.set("direction", "-1");
    url.searchParams.set("limit", String(limit));
    for (const field of ["downloads", "likes", "lastModified", "gated", "siblings", "tags"]) url.searchParams.append("expand[]", field);
    if (cursor) url.searchParams.set("cursor", cursor.slice(0, 4000));

    const { body, headers } = await this.remote.json(url);
    if (!Array.isArray(body)) throw this.remote.unexpected();
    const models = body as RawModel[];
    const link = /<([^>]+)>;\s*rel="next"/.exec(headers.get("link") ?? "")?.[1];
    return {
      results: models.flatMap((model) => {
        const id = typeof model.id === "string" ? parseRepoId(model.id) : null;
        if (!id) return [];
        return [{ id, author: id.split("/")[0], ...facts(model), likely: filesOf(model).some(({ path, blocked }) => !blocked && !path.includes("/")), adult: tagsOf(model).includes("not-for-all-audiences") }];
      }),
      next: link ? new URL(link, this.remote.base).searchParams.get("cursor") : null,
    };
  }

  /** Everything about one repository, with each model file checked from its first bytes, or with "only" just that one. */
  async open(text: string, { signal, only }: { signal?: AbortSignal; only?: string } = {}): Promise<HubRepo> {
    const id = parseRepoId(text);
    if (!id) throw new HubError("Type a model as author/name, or paste its huggingface.co address.");
    const place = only ? `${id}:${only}` : id;
    for (const cached of [this.repos.get(id), this.repos.get(place)]) if (cached && Date.now() - cached.at < 5 * 60_000) return cached.repo;

    const { tags, ...rest } = await this.facts(id, signal);
    void tags; // only for the catalog
    const { revision, files } = rest;
    const pending = files.filter(({ state, path }) => state === "unchecked" && (!only || path === only));
    for (const file of pending.slice(MAX_CHECKED)) file.note = "Not checked yet, because this repository has many files. It is checked before a download.";
    let access = true;
    const queue = pending.slice(0, MAX_CHECKED);
    await Promise.all(
      Array.from({ length: 6 }, async () => {
        for (let file = queue.shift(); file; file = queue.shift()) {
          if ((await this.check(id, revision, file, signal)) === "denied") access = false;
        }
      }),
    );
    const order = { ready: 0, untested: 1, unchecked: 2, blocked: 3 };
    files.sort((a, b) => order[a.state] - order[b.state] || a.path.localeCompare(b.path));
    const repo: HubRepo = { ...rest, author: id.split("/")[0], url: `${HOME}/${id}`, access };
    this.repos.set(place, { at: Date.now(), repo });
    return repo;
  }

  /** What a repository says about itself, without a look into its files. */
  async facts(id: string, signal?: AbortSignal): Promise<RepoFacts> {
    if (parseRepoId(id) !== id) throw new HubError("Type a model as author/name, or paste its huggingface.co address.");
    const model = (await this.remote.json(new URL(`/api/models/${id}?blobs=true`, this.remote.base), { signal })).body as RawModel;
    const revision = String(model.sha);
    if (!isCommit(revision)) throw this.remote.unexpected();
    const card = model.cardData ?? {};
    return {
      id,
      revision,
      license: word(card.license_name) ?? word(card.license) ?? "not stated",
      ...facts(model),
      tags: tagsOf(model),
      files: filesOf(model).map(({ path, size, sha256, blocked }) => ({ path, size, sha256, state: blocked ? "blocked" : "unchecked", kind: null, note: blocked, memory: null })),
    };
  }

  /** Fills in whether a file can run. "denied" means that it needs access. */
  async check(id: string, revision: string, file: HubFile, signal?: AbortSignal): Promise<"denied" | undefined> {
    try {
      const kind = await this.inspect(id, revision, file, signal);
      file.kind = kind.role === "checkpoint" || kind.role === "flux" ? kindLabel(kind) : null;
      if (kind.role === "checkpoint") {
        file.family = kind.family;
        file.variant = kind.variant;
        file.state = kind.family === "flux" ? "untested" : "ready";
        file.note = kind.family === "flux" ? "Complete, and the engine's guide covers FLUX.1, but no FLUX model has been tried in this app yet." : null;
        file.memory = kind.diffusion + 1.5e9;
      } else if (kind.role === "flux") {
        file.state = "blocked";
        file.note = `This is only the diffusion model. It also needs ${Object.values(FLUX_PARTS).join(", ")}. Installing FLUX in parts isn't offered, because that setup hasn't been tested in this app.`;
      } else {
        file.state = "blocked";
        file.note = `This is ${FLUX_PARTS[kind.role]}. It isn't a complete model.`;
      }
    } catch (error) {
      if (error instanceof HubError && error.httpStatus === 403) {
        file.state = "blocked";
        file.note = "Needs access. Request it on the model's page first.";
        return "denied";
      }
      if (error instanceof ModelError) {
        file.state = "blocked";
        file.note = error.message;
      } else file.note = "It couldn't be checked just now. It is checked again before a download.";
    }
  }

  private async inspect(id: string, revision: string, file: HubFile, signal?: AbortSignal): Promise<Description> {
    const limit = AbortSignal.any([AbortSignal.timeout(CHECK_MS), ...(signal ? [signal] : [])]); // a server that goes quiet
    const range = async (from: number, length: number) => {
      const to = Math.min(file.size, from + length) - 1;
      const response = await this.file(id, revision, file.path, { headers: { Range: `bytes=${from}-${to}` }, signal: limit });
      if (response.status !== 206) {
        await response.body?.cancel();
        throw new HubError("The download server ignored a request for part of a file.", 502);
      }
      return readBytes(response, to - from + 1);
    };
    const start = await range(0, FIRST_BYTES);
    const length = headerLength(start, file.size);
    if (length > MAX_HEADER / 4) throw new ModelError("This file's header is unusually large, so it isn't trusted.");
    const rest = length + 8 > start.length ? await range(start.length, length + 8 - start.length) : Buffer.alloc(0);
    return classify(parseHeader(Buffer.concat([start, rest]).subarray(8, 8 + length), file.size), file.path.split("/").at(-1)!);
  }

  /** Asks for a file at an exact commit. */
  file(id: string, revision: string, file: string, options: RequestOptions = {}) {
    if (!parseRepoId(id) || !isCommit(revision) || !isSafePath(file)) throw new HubError("That isn't a valid model file.");
    return this.remote.request(new URL(`/${id}/resolve/${revision}/${file.split("/").map(encodeURIComponent).join("/")}`, this.remote.base), { ...options, slow: true });
  }
}

const tagsOf = ({ tags }: RawModel) => (Array.isArray(tags) ? tags.filter((tag): tag is string => typeof tag === "string").slice(0, 200) : []);

const facts = (model: RawModel) => ({
  downloads: count(model.downloads),
  likes: count(model.likes),
  updatedAt: word(model.lastModified),
  gated: model.gated !== false && model.gated !== undefined && model.gated !== null,
});

/** The model files of a repository. Ones that can be ruled out by name say why. */
function filesOf({ siblings }: RawModel) {
  return (Array.isArray(siblings) ? siblings : []).flatMap(({ rfilename, size, lfs }) => {
    if (typeof rfilename !== "string" || !isSafePath(rfilename) || !/\.(safetensors|ckpt|pt|pth|bin|gguf|sft)$/i.test(rfilename)) return [];
    const sha256 = typeof lfs?.sha256 === "string" && SHA256.test(lfs.sha256) ? lfs.sha256 : null;
    return [{ path: rfilename, size: count(size), sha256, blocked: ruledOut(rfilename) }];
  });
}

function ruledOut(file: string) {
  if (/\.(ckpt|pt|pth|bin)$/i.test(file)) return "This older format can contain programs, so it is never loaded. Look for a .safetensors file.";
  if (/\.gguf$/i.test(file)) return "GGUF files aren't supported yet.";
  if (/-\d{5}-of-\d{5}\./.test(file)) return "This is one piece of a split model. Choose a single-file checkpoint.";
  if (/(^|\/)(unet|transformer|vae|vae_[^/]*|text_encoder(_\d)?|safety_checker|image_encoder|prior|controlnet)\//.test(file)) return "This is one part of a Diffusers folder, which other programs use. Choose a single-file checkpoint.";
  return null;
}
