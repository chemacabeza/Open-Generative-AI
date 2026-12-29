import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface Behavior {
  /** Ends the connection after this many bytes, this many times. */
  cut?: { after: number; times: number };
  /** Sends this many bytes and then nothing. */
  hold?: number;
  corrupt?: boolean;
  /** Sends a web page instead of the file, as a sign-in page would be. */
  page?: boolean;
  /** Sends the whole file when asked for the rest, or another part than was asked for. */
  range?: "ignored" | "wrong";
  /** Answers with this error, this many times. */
  error?: { status: number; times: number; retryAfter?: string };
}

export interface FakeFile {
  id: number;
  bytes: Buffer;
  /** Larger than the bytes, if only the start exists. */
  size?: number;
  behavior: Behavior;
}

const listen = (server: Server) => new Promise<number>((resolve) => server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)));
export const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

/** Serves files like a storage service: ranges, broken connections, and a record of what it was told. */
class Storage {
  readonly files = new Map<string, FakeFile>();
  readonly requests: { path: string; range: string | undefined; authorization: string | undefined }[] = [];
  readonly server = createServer((request, response) => this.answer(request, response));
  sent = 0;
  port = 0;

  private answer({ url, headers }: IncomingMessage, response: ServerResponse) {
    const path = decodeURIComponent(new URL(url!, "http://x").pathname);
    this.requests.push({ path, range: headers.range, authorization: headers.authorization });
    const file = this.files.get(path);
    if (!file) return response.writeHead(404).end();
    const { behavior, bytes } = file;
    if (behavior.error && behavior.error.times-- > 0) return response.writeHead(behavior.error.status, behavior.error.retryAfter ? { "retry-after": behavior.error.retryAfter } : {}).end();
    if (behavior.page) return response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end("<html>Sign in</html>".padEnd(bytes.length));
    if (behavior.range === "ignored") delete headers.range;
    const [, from, to] = /^bytes=(\d+)-(\d*)$/.exec(headers.range ?? "") ?? [];
    const start = Number(from ?? 0);
    const total = file.size ?? bytes.length;
    const end = Math.min(to ? Number(to) : total - 1, bytes.length - 1);
    let body = bytes.subarray(start, end + 1);
    if (behavior.corrupt) body = Buffer.alloc(body.length, 7);
    response.writeHead(headers.range ? 206 : 200, { "content-length": body.length, ...(headers.range && { "content-range": `bytes ${behavior.range === "wrong" ? 0 : start}-${end}/${total}` }) });
    if (behavior.cut && behavior.cut.times > 0) {
      behavior.cut.times--;
      this.sent += Math.min(behavior.cut.after, body.length);
      return response.write(body.subarray(0, behavior.cut.after), () => setTimeout(() => response.destroy(), 100)); // time for the bytes to arrive
    }
    if (behavior.hold !== undefined) {
      this.sent += behavior.hold;
      return response.write(body.subarray(0, behavior.hold));
    }
    this.sent += body.length;
    response.end(body);
  }
}

abstract class Fake {
  readonly storage = new Storage();
  private readonly server = createServer((request, response) => this.api(request, response));
  /** Where downloads are redirected. Another origin than the API's, as in reality. */
  redirect = "";
  url = "";
  protected abstract api(request: IncomingMessage, response: ServerResponse): void;

  async start() {
    this.storage.port = await listen(this.storage.server);
    this.redirect = `http://127.0.0.1:${this.storage.port}`;
    this.url = `http://127.0.0.1:${await listen(this.server)}`;
    return this;
  }

  stop() {
    for (const server of [this.server, this.storage.server]) {
      server.closeAllConnections();
      server.close();
    }
  }

  protected json(response: ServerResponse, body: unknown, headers: Record<string, string> = {}) {
    response.writeHead(200, { "content-type": "application/json", ...headers }).end(JSON.stringify(body));
  }
}

export interface FakeLoraModel {
  id: number;
  name: string;
  author?: string;
  type?: string;
  versions: { id: number; name: string; baseModel?: string; words?: string[]; files: { id: number; name?: string; bytes: Buffer; type?: string; format?: string; hash?: string; weights?: string }[]; images?: FakePicture[]; extra?: object }[];
  description?: string;
}

export interface FakePicture {
  id: number;
  bytes: Buffer;
  prompt?: string;
  /** Who posted it, if it wasn't the creator. */
  by?: string;
  level?: number;
}

export class FakeCivitai extends Fake {
  models: FakeLoraModel[] = [];
  pageSize = 2;
  /** Pages from this one on fail, with this status. */
  broken: { page: number; status: number } | null = null;
  key = "civitai-test-key";
  readonly calls: { path: string; authorization: string | undefined }[] = [];

  behave(fileId: number, behavior: Behavior) {
    for (const file of this.storage.files.values()) if (file.id === fileId) file.behavior = behavior;
  }

  get downloads() {
    return this.calls.filter(({ path }) => path.startsWith("/api/download/")).length;
  }

  /** The address of the original. The smaller one is the same file here. */
  private picture({ id, bytes }: FakePicture) {
    for (const size of ["original=true", "width=90,optimized=true"]) {
      const key = `/pictures/${id}/${size}/${id}.${size === "original=true" ? "jpeg" : "webp"}`;
      if (!this.storage.files.has(key)) this.storage.files.set(key, { id, bytes, behavior: {} });
    }
    return `${this.url}/pictures/${id}/original=true/${id}.jpeg`;
  }

  private raw({ id, name, author = "maker", type = "LORA", versions, description = "" }: FakeLoraModel) {
    return {
      id, name, type, description, creator: { username: author }, stats: { downloadCount: 1000 - id }, allowNoCredit: true, allowCommercialUse: ["Image"], allowDerivatives: true, allowDifferentLicense: false,
      modelVersions: versions.map((version) => ({
        id: version.id, name: version.name, baseModel: version.baseModel ?? "SDXL 1.0", trainedWords: version.words ?? [], publishedAt: "2026-01-01T00:00:00Z", availability: "Public", ...version.extra,
        images: (version.images ?? []).map((picture) => ({ id: picture.id, url: this.picture(picture), type: "image", width: 90, height: 120, nsfwLevel: picture.level ?? 1 })),
        files: version.files.map((file) => {
          const key = `/files/${version.id}/${file.id}`;
          if (!this.storage.files.has(key)) this.storage.files.set(key, { id: file.id, bytes: file.bytes, behavior: {} });
          return { id: file.id, name: file.name ?? `${name}.safetensors`, type: file.type ?? "Model", sizeKB: file.bytes.length / 1024, metadata: { format: file.format ?? "SafeTensor" }, hashes: { SHA256: (file.hash ?? sha256(file.bytes)).toUpperCase(), ...(file.weights && { AutoV3: file.weights.toUpperCase() }) }, primary: true };
        }),
      })),
    };
  }

  protected api({ url, headers }: IncomingMessage, response: ServerResponse) {
    const { pathname, searchParams } = new URL(url!, "http://x");
    this.calls.push({ path: url!, authorization: headers.authorization });
    const one = /^\/api\/v1\/models\/(\d+)$/.exec(pathname)?.[1];
    if (one) {
      const model = this.models.find(({ id }) => id === Number(one));
      return model ? this.json(response, this.raw(model)) : void response.writeHead(404).end("{}");
    }
    const hash = /^\/api\/v1\/model-versions\/by-hash\/([0-9a-f]{64})$/i.exec(pathname)?.[1];
    if (hash) {
      const model = this.models.find((each) => JSON.stringify(this.raw(each)).toLowerCase().includes(hash.toLowerCase()));
      return model ? this.json(response, { modelId: model.id }) : void response.writeHead(404).end("{}");
    }
    if (pathname === "/api/v1/me") return headers.authorization === `Bearer ${this.key}` ? this.json(response, { id: 1, username: "maker" }) : void response.writeHead(401).end(`{"error":"Unauthorized"}`);
    if (pathname === "/api/v1/models") {
      const at = Number(searchParams.get("cursor") ?? 0);
      if (this.broken && at >= this.broken.page) return void response.writeHead(this.broken.status, { "retry-after": "60" }).end();
      const all = this.models.filter(({ author = "maker" }) => author === searchParams.get("username") || author === "someone-else");
      const next = (at + 1) * this.pageSize < all.length ? { nextCursor: String(at + 1) } : {};
      return this.json(response, { items: all.slice(at * this.pageSize, (at + 1) * this.pageSize).map((model) => this.raw(model)), metadata: next });
    }
    if (pathname === "/api/v1/images") {
      const version = this.models.flatMap(({ versions, author = "maker" }) => versions.map((each) => ({ ...each, author }))).find((each) => each.id === Number(searchParams.get("modelVersionId")));
      return this.json(response, { items: (version?.images ?? []).map((picture) => ({ id: picture.id, url: this.picture(picture), type: "image", width: 90, height: 120, nsfwLevel: "None", browsingLevel: picture.level ?? 1, username: picture.by ?? version!.author, createdAt: "2026-01-02T00:00:00Z", meta: picture.prompt && searchParams.get("withMeta") ? { id: picture.id, meta: { prompt: picture.prompt, sampler: "Euler a", steps: 30 } } : null })), metadata: {} });
    }
    if (pathname.startsWith("/pictures/")) return void response.writeHead(302, { location: `${this.redirect}${pathname}` }).end();
    const version = /^\/api\/download\/models\/(\d+)$/.exec(pathname)?.[1];
    if (!version) return void response.writeHead(404).end();
    if (headers.authorization !== `Bearer ${this.key}`) return void response.writeHead(401).end("{}");
    response.writeHead(307, { location: `${this.redirect}/files/${version}/${searchParams.get("fileId")}?signature=secret` }).end();
  }
}

/** Only the start of a large file. The rest reads as zeros, and the checksum is what the service claims. */
export interface PublishedFile {
  head: Buffer;
  size: number;
  sha256: string;
}

export interface FakeRepo {
  id: string;
  sha: string;
  gated?: false | "auto";
  tags?: string[];
  downloads?: number;
  files: Record<string, Buffer | number | PublishedFile>;
}

export class FakeHub extends Fake {
  repos: FakeRepo[] = [];
  pageSize = 2;
  token = "hf-test-token";
  readonly calls: { path: string; authorization: string | undefined }[] = [];

  behave(name: string, behavior: Behavior) {
    for (const [path, file] of this.storage.files) if (path.endsWith(`/${name}`)) file.behavior = behavior;
  }

  private raw({ id, sha, gated = false, files, tags = [], downloads = 10 }: FakeRepo) {
    return {
      id, sha, gated, tags, downloads, likes: 1, lastModified: "2026-01-02T00:00:00Z", cardData: { license: "openrail++" },
      siblings: Object.entries(files).map(([rfilename, bytes]) => {
        if (typeof bytes === "number") return { rfilename, size: bytes };
        const key = `/${id}/${sha}/${rfilename}`;
        if ("head" in bytes) {
          this.storage.files.set(key, { id: 0, bytes: Buffer.concat([bytes.head, Buffer.alloc(512 * 1024 - bytes.head.length)]), size: bytes.size, behavior: {} });
          return { rfilename, size: bytes.size, lfs: { sha256: bytes.sha256 } };
        }
        if (!this.storage.files.has(key)) this.storage.files.set(key, { id: 0, bytes, behavior: {} });
        return { rfilename, size: bytes.length, lfs: { sha256: sha256(bytes) } };
      }),
    };
  }

  protected api({ url, headers }: IncomingMessage, response: ServerResponse) {
    const { pathname, searchParams } = new URL(url!, "http://x");
    this.calls.push({ path: url!, authorization: headers.authorization });
    if (pathname === "/api/whoami-v2") return headers.authorization === `Bearer ${this.token}` ? this.json(response, { type: "user", name: "tester" }) : void response.writeHead(401).end(`{"error":"Invalid username or password."}`);
    if (pathname === "/api/models") {
      const search = (searchParams.get("search") ?? "").toLowerCase();
      const found = this.repos.filter(({ id }) => id.toLowerCase().includes(search));
      const at = Number(searchParams.get("cursor") ?? 0);
      const link: Record<string, string> = at + this.pageSize < found.length ? { link: `<${this.url}/api/models?cursor=${at + this.pageSize}>; rel="next"` } : {};
      return this.json(response, found.slice(at, at + this.pageSize).map((repo) => this.raw(repo)), link);
    }
    const [, id, revision, file] = /^\/([^/]+\/[^/]+)\/resolve\/([0-9a-f]{40})\/(.+)$/.exec(decodeURIComponent(pathname)) ?? [];
    const repo = this.repos.find((each) => pathname === `/api/models/${each.id}` || each.id === id);
    if (!repo) return void response.writeHead(401).end();
    if (!id) return this.json(response, this.raw(repo));
    if (repo.gated && headers.authorization !== `Bearer ${this.token}`) return void response.writeHead(401).end();
    response.writeHead(302, { location: `${this.redirect}/${id}/${revision}/${file}` }).end();
  }
}
