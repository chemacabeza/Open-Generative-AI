import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { GoogleAccount, LinkState } from "../../photos";
import { KnownError } from "../errors";

/** The only permission that is asked for: to see what the user picks on Google's own page. */
export const SCOPE = "https://www.googleapis.com/auth/photospicker.mediaitems.readonly";
const TRIES = [0, 3000, 12_000];
const MAX_PAGE = 4e6;

export class GoogleError extends KnownError {}

export interface Picked {
  id: string;
  type: string;
  mediaFile: { baseUrl: string; mimeType: string; filename: string; mediaFileMetadata?: { width?: number; height?: number } };
}
interface Saved {
  clientId?: string;
  clientSecret?: string;
  refresh?: string;
  /** Google didn't accept the last one anymore. */
  ended?: boolean;
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const decode = (text: string) => text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(amp|lt|gt|quot|apos|nbsp));/gi, (_, ten, hex, name) => (name ? { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " }[(name as string).toLowerCase()]! : String.fromCodePoint(ten ? Number(ten) : parseInt(hex, 16))));

/**
 * Everything that talks to Google. Links are opened like any visitor would, for the title and the cover that
 * Google publishes for link previews. Pictures only come from the official Photos Picker, after the user chose them.
 */
export class Google {
  private readonly file: string;
  private access: { token: string; until: number } | null = null;
  private asked: { state: string; verifier: string; redirect: string; until: number } | null = null;

  /** "stand-in" takes the place of all of Google's servers in tests. */
  constructor(data: string, private readonly standIn?: string, private readonly wait: readonly number[] = TRIES) {
    this.file = path.join(data, "google-photos.json");
  }

  private at(url: string) {
    if (!this.standIn) return url;
    const { host, pathname, search } = new URL(url);
    return `${this.standIn}/${host}${pathname}${search}`;
  }

  private saved(): Saved {
    try {
      return JSON.parse(readFileSync(this.file, "utf8")) as Saved;
    } catch {
      return {};
    }
  }

  private save(next: Saved) {
    mkdirSync(path.dirname(this.file), { recursive: true });
    writeFileSync(`${this.file}.tmp`, JSON.stringify(next), { mode: 0o600, flush: true });
    chmodSync(`${this.file}.tmp`, 0o600);
    renameSync(`${this.file}.tmp`, this.file);
  }

  view(): Omit<GoogleAccount, "picking"> {
    const { clientId, clientSecret, refresh, ended } = this.saved();
    return { configured: Boolean(clientId && clientSecret), state: refresh ? (ended ? "reconnect" : "connected") : "off" };
  }

  /** Tries again after a lost connection or an overloaded server, not after a real answer. */
  private async ask(url: string, options: RequestInit = {}): Promise<Response> {
    let last: unknown;
    for (const wait of this.wait) {
      if (wait) await pause(wait);
      try {
        const response = await fetch(this.at(url), { ...options, redirect: "manual", signal: AbortSignal.timeout(60_000) });
        if (response.status !== 429 && response.status < 500) return response;
        last = new GoogleError(`Google answered with error ${response.status}. Try again later.`, 502);
      } catch {
        last = new GoogleError("Google can't be reached. Check your internet connection.", 502);
      }
    }
    throw last;
  }

  // ---------- Links ----------

  /** What a shared link shows to anyone. It never signs in, and never leaves Google Photos. */
  async look(link: string): Promise<{ state: LinkState; title: string | null; cover: string | null }> {
    const none = (state: LinkState) => ({ state, title: null, cover: null });
    let url = link;
    for (let hop = 0; hop < 6; hop++) {
      const response = await this.ask(url, { headers: { "User-Agent": "Mozilla/5.0 (compatible; link-preview)", "Accept-Language": "en" } });
      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel();
        const next = new URL(response.headers.get("location") ?? "", url);
        if (next.hostname === "accounts.google.com") return none("sign-in");
        if (next.protocol !== "https:" || !["photos.app.goo.gl", "photos.google.com"].includes(next.hostname)) return none("gone");
        url = next.href;
        continue;
      }
      if (response.status === 401 || response.status === 403) return none("sign-in");
      if (!response.ok) return none("gone");
      const text = (await read(response, MAX_PAGE, true)).toString("utf8");
      const tag = (name: string) => decode(new RegExp(`<meta property=["']og:${name}["'] content=["']([^"']*)["']`).exec(text)?.[1] ?? "").trim() || null;
      const cover = tag("image");
      return { state: tag("title") ? "open" : "gone", title: tag("title"), cover: cover && isMedia(cover) ? cover : null };
    }
    return none("gone");
  }

  /** The published cover. Link previews are small and wide, so the same picture is asked for upright and larger first. */
  async cover(url: string): Promise<Buffer> {
    const upright = url.replace(/=w\d+-h\d+(?:-[a-z]+)*$/, "=w900-h1200-p-k");
    if (upright !== url) {
      const larger = await this.ask(upright).catch(() => null);
      if (larger?.ok) return read(larger, 10e6);
      await larger?.body?.cancel();
    }
    const response = await this.ask(url);
    if (!response.ok) throw new GoogleError("The cover couldn't be downloaded.");
    return read(response, 10e6);
  }

  // ---------- Signing in ----------

  setClient(id: unknown, secret: unknown) {
    const [clientId, clientSecret] = [id, secret].map((each) => (typeof each === "string" ? each.trim() : ""));
    if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(clientId)) throw new GoogleError("The client ID ends with .apps.googleusercontent.com. Copy it from the Google Cloud console.");
    if (!/^[\w-]{10,100}$/.test(clientSecret)) throw new GoogleError("That doesn't look like a client secret. Copy it from the Google Cloud console.");
    this.access = null;
    this.save({ clientId, clientSecret });
  }

  /** The address of Google's own sign-in page. */
  begin(redirect: string): string {
    const { clientId } = this.saved();
    if (!clientId) throw new GoogleError("Enter your Google client first.");
    const [state, verifier] = [randomBytes(24).toString("base64url"), randomBytes(48).toString("base64url")];
    this.asked = { state, verifier, redirect, until: Date.now() + 15 * 60_000 };
    const query = new URLSearchParams({ client_id: clientId, redirect_uri: redirect, response_type: "code", scope: SCOPE, state, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", access_type: "offline", prompt: "consent" });
    return this.at(`https://accounts.google.com/o/oauth2/v2/auth?${query}`);
  }

  async finish(state: string | null, code: string | null, problem: string | null) {
    const asked = this.asked;
    this.asked = null;
    if (!asked || asked.until < Date.now() || state !== asked.state) throw new GoogleError("That sign-in is too old, or wasn't started here. Choose “Sign in with Google” again.");
    if (problem || !code) throw new GoogleError(problem === "access_denied" ? "You didn't allow access, so nothing was connected." : "Google didn't finish the sign-in. Try again.");
    const answer = await this.token({ grant_type: "authorization_code", code, code_verifier: asked.verifier, redirect_uri: asked.redirect });
    if (!answer.scope?.split(" ").includes(SCOPE)) throw new GoogleError("The permission to see the photos you pick wasn't given. Connect again and leave it checked.");
    if (!answer.refresh_token) throw new GoogleError("Google didn't finish the sign-in. Try again.");
    this.save({ ...this.saved(), refresh: answer.refresh_token, ended: false });
  }

  private async token(fields: Record<string, string>) {
    const { clientId = "", clientSecret = "" } = this.saved();
    const response = await this.ask("https://oauth2.googleapis.com/token", { method: "POST", body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, ...fields }) });
    const answer = (await response.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; error?: string };
    if (!response.ok || !answer.access_token) {
      if (answer.error === "invalid_grant" && fields.grant_type === "refresh_token") {
        this.save({ ...this.saved(), ended: true });
        throw new GoogleError("Google ended the connection. Choose “Reconnect account”.");
      }
      throw new GoogleError(answer.error === "invalid_client" ? "Google doesn't know this client ID and secret. Enter them again." : "Google didn't finish the sign-in. Try again.");
    }
    this.access = { token: answer.access_token, until: Date.now() + ((answer.expires_in ?? 3600) - 120) * 1000 };
    return answer;
  }

  private async bearer() {
    const { refresh, ended } = this.saved();
    if (!refresh || ended) throw new GoogleError("Connect Google Photos first.");
    if (!this.access || this.access.until < Date.now()) await this.token({ grant_type: "refresh_token", refresh_token: refresh });
    return { Authorization: `Bearer ${this.access!.token}` };
  }

  /** Takes the permission back at Google too, and forgets it here in any case. */
  async disconnect(everything: boolean) {
    const { refresh, clientId, clientSecret } = this.saved();
    this.access = null;
    if (everything && existsSync(this.file)) rmSync(this.file);
    else this.save({ clientId, clientSecret });
    if (refresh) await this.ask("https://oauth2.googleapis.com/revoke", { method: "POST", body: new URLSearchParams({ token: refresh }) }).catch(() => undefined);
  }

  // ---------- The official picker ----------

  private async picker<T>(url: string, method = "GET"): Promise<T> {
    const response = await this.ask(`https://photospicker.googleapis.com/v1/${url}`, { method, headers: { ...(await this.bearer()), ...(method === "POST" && { "Content-Type": "application/json" }) }, ...(method === "POST" && { body: "{}" }) });
    const answer = (await response.json().catch(() => ({}))) as T & { error?: { status?: string } };
    if (response.ok) return answer;
    if (answer.error?.status === "FAILED_PRECONDITION") throw new GoogleError("This Google account has no Google Photos library.");
    if (response.status === 403) throw new GoogleError("Google refused. Check that the Google Photos Picker API is enabled in your Google Cloud project.");
    if (response.status === 404) throw new GoogleError("That selection has expired. Choose “Select photos” again.", 404);
    throw new GoogleError("Google Photos didn't accept the request. Reconnect the account and try again.");
  }

  start = () => this.picker<{ id: string; pickerUri: string; expireTime?: string }>("sessions", "POST");
  session = (id: string) => this.picker<{ mediaItemsSet?: boolean; pollingConfig?: { pollInterval?: string } }>(`sessions/${encodeURIComponent(id)}`);
  end = (id: string) => this.picker(`sessions/${encodeURIComponent(id)}`, "DELETE");

  async picked(id: string): Promise<Picked[]> {
    const all: Picked[] = [];
    for (let page = ""; ; ) {
      const answer = await this.picker<{ mediaItems?: Picked[]; nextPageToken?: string }>(`mediaItems?${new URLSearchParams({ sessionId: id, pageSize: "100", ...(page && { pageToken: page }) })}`);
      all.push(...(answer.mediaItems ?? []));
      page = answer.nextPageToken ?? "";
      if (!page || all.length > 5000) return all;
    }
  }

  /** The original. "as" asks for a JPEG of that size instead, for types that browsers don't show. */
  async download({ mediaFile }: Picked, limit: number, as?: [width: number, height: number]): Promise<Buffer> {
    if (!isMedia(mediaFile.baseUrl)) throw new GoogleError("it has an unexpected address");
    const response = await this.ask(`${mediaFile.baseUrl}${as ? `=w${as[0]}-h${as[1]}` : "=d"}`, { headers: await this.bearer() });
    if (!response.ok) throw new GoogleError(`Google answered with error ${response.status}`);
    return read(response, limit);
  }
}

/** The permission is only ever sent to Google's own picture servers. */
function isMedia(url: string) {
  const { protocol, hostname } = URL.canParse(url) ? new URL(url) : { protocol: "", hostname: "" };
  return protocol === "https:" && hostname.endsWith(".googleusercontent.com");
}

async function read(response: Response, limit: number, cut = false): Promise<Buffer> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of response.body as unknown as AsyncIterable<Uint8Array>) {
    size += part.length;
    if (size > limit && !cut) throw new GoogleError("it is too large");
    parts.push(part);
    if (size > limit) break;
  }
  return Buffer.concat(parts);
}
