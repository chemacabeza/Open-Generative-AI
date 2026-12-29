import { KnownError } from "../errors";

/** A problem with a remote service, worth showing in these words. */
export class HubError extends KnownError {
  constructor(
    message: string,
    httpStatus = 400,
    /** Trying again later may work. */
    readonly temporary = false,
    readonly retryAfterMs = 0,
  ) {
    super(message, httpStatus);
  }
}

export interface Service {
  name: string;
  home: string;
  /** Hosts that the service itself redirects downloads to. */
  trusts: (url: URL) => boolean;
  /** Shown when access is refused. */
  denied: string;
  /** A redirect that means "sign in first". */
  signIn?: (url: URL) => boolean;
}

export interface RequestOptions {
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /** For files, which may take hours. Only connecting is timed. */
  slow?: boolean;
}

const LOOPBACK = /^(127\.0\.0\.1|localhost)$/;
const TIMEOUT_MS = 20_000;
const MAX_JSON = 32 * 1024 * 1024;

/** Requests to one service. Follows redirects by hand: only to trusted hosts, and the token only ever goes to the first one. */
export class Remote {
  readonly base: URL;

  /** Another base is only accepted on this computer, for tests. */
  constructor(
    private readonly service: Service,
    private token: string | null = null,
    base = service.home,
  ) {
    const url = new URL(base);
    if (url.origin !== service.home && !LOOPBACK.test(url.hostname)) throw new Error(`The address must be ${service.home}`);
    this.base = url;
  }

  get hasToken() {
    return this.token !== null;
  }

  use(token: string | null) {
    this.token = token;
  }

  async request(url: URL, { headers = {}, signal, slow = false }: RequestOptions = {}, token = this.token): Promise<Response> {
    const { name } = this.service;
    const connect = new AbortController();
    const timer = setTimeout(() => connect.abort(), TIMEOUT_MS);
    const signals = [connect.signal, ...(signal ? [signal] : []), ...(slow ? [] : [AbortSignal.timeout(2 * TIMEOUT_MS)])];
    try {
      for (let hop = 0; hop < 5; hop++) {
        const own = url.origin === this.base.origin;
        const response = await fetch(url, {
          headers: { ...headers, "Accept-Encoding": "identity", ...(own && token && { Authorization: `Bearer ${token}` }) },
          redirect: "manual",
          cache: "no-store",
          signal: AbortSignal.any(signals),
        });
        if (response.status >= 300 && response.status < 400) {
          await response.body?.cancel();
          url = new URL(response.headers.get("location") ?? "", url);
          if (this.service.signIn?.(url)) throw this.refusal(401, true, null);
          if (!this.allowed(url)) throw new HubError(`${name} redirected to ${url.hostname}, which isn't a trusted address, so nothing was downloaded.`, 502);
          continue;
        }
        if (response.ok) return response;
        await response.body?.cancel();
        throw this.refusal(response.status, own, response.headers.get("retry-after"));
      }
      throw new HubError(`${name} redirected too many times.`, 502);
    } catch (error) {
      if (error instanceof HubError || signal?.aborted) throw error;
      throw new HubError(`${name} can't be reached. Check your internet connection. Installed models still work offline.`, 502, true);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Another token is only for checking it, before it is kept. */
  async json(url: URL, options?: RequestOptions, token?: string) {
    const response = await this.request(url, options, token);
    return { body: await this.readJson(response), headers: response.headers };
  }

  private async readJson(response: Response): Promise<unknown> {
    try {
      return JSON.parse((await readBytes(response, MAX_JSON)).toString("utf8"));
    } catch (error) {
      if (error instanceof HubError) throw error;
      throw this.unexpected();
    }
  }

  unexpected() {
    return new HubError(`${this.service.name} sent an unexpected answer. Try again later.`, 502, true);
  }

  private allowed(url: URL) {
    if (this.base.origin !== this.service.home) return LOOPBACK.test(url.hostname);
    return url.protocol === "https:" && url.port === "" && !url.username && this.service.trusts(url);
  }

  private refusal(status: number, own: boolean, retryAfter: string | null) {
    const { name, denied } = this.service;
    const wait = Math.min(Math.max(Number(retryAfter) || 0, 0), 600) * 1000;
    if (status === 429) return new HubError(`${name} is limiting requests from this connection. Wait a few minutes, then try again.`, 503, true, wait);
    // A signed address expires, so a refusal by the download server is worth one more try with a new one.
    if (status === 401 || status === 403) return own ? new HubError(denied, 403) : new HubError("The download address expired.", 502, true);
    if (status === 404) return new HubError(`${name} has no such page or file.`, 404);
    return new HubError(own ? `${name} answered with error ${status}. Try again later.` : `The download server answered with error ${status}. Try again.`, 502, status >= 500, wait);
  }
}

export async function readBytes(response: Response, limit: number) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    if (size > limit) throw new HubError("The server sent more than was asked for.", 502);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
