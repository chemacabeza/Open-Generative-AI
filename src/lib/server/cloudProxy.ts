import { isStudio, studioOf, type StudioId } from "../studios";
import { jsonError } from "./http";
import { MUAPI_URL } from "./providers/muapi";
import { forwardUpload, isBlockedFileType, validateUploadProxyTarget } from "./uploadTarget";

const TIMEOUT_MS = 5 * 60_000;
const SEGMENT = /^[\w.~:@+-]{1,200}$/;
const AREAS = { v1: "api/v1", workflow: "workflow", agents: "agents", app: "app" } as const;
export type Area = keyof typeof AREAS;

/** Where the studios' pages send a chosen file, instead of to the storage service itself. */
const UPLOAD_PATH = "/api/upload-binary";
/** These answer with an ID too, but make nothing that belongs in the history. */
const NOT_MADE = /^(upload_file|creative-agent|predictions|account|history|models|app)(\/|$)|estimate/;

export interface Accepted { studio: StudioId; providerJobId: string; endpoint: string; prompt: string; credits?: number }

/**
 * Passes on what the studios' pages ask of MuAPI. The key is added here and is never sent to the page,
 * the page can't choose another host, and a request is sent once, whatever happens to its answer.
 */
export class CloudProxy {
  private readonly base: URL;

  constructor(private readonly options: { key: string | null; base?: string; accepted: (what: Accepted) => void; fetch?: typeof fetch }) {
    this.base = new URL(options.base || MUAPI_URL);
    if (this.base.protocol !== "https:" && !["127.0.0.1", "localhost", "[::1]"].includes(this.base.hostname)) throw new Error("MUAPI_BASE_URL must use HTTPS");
  }

  async forward(area: Area, segments: readonly string[], request: Request): Promise<Response> {
    const { key } = this.options;
    if (!key) return jsonError(401, "MuAPI Cloud isn’t set up, so nothing was sent.");
    // Next.js hands over decoded segments, so a slash or a dot pair in one would change the address.
    if (segments.some((each) => !SEGMENT.test(each) || /^\.+$/.test(each))) return jsonError(400, "That address isn’t valid.");
    const path = segments.join("/");
    const target = new URL(`/${[AREAS[area], path].filter(Boolean).join("/")}`, this.base);
    if (area === "app" && path === "get_upload_file") target.pathname = "/app/get_file_upload_url";
    target.search = new URL(request.url).search;

    const type = request.headers.get("content-type");
    const body = request.method === "GET" || request.method === "HEAD" ? undefined : await request.arrayBuffer();
    let answer: Response;
    try {
      answer = await (this.options.fetch ?? fetch)(target, {
        method: request.method,
        headers: { "x-api-key": key, Accept: "application/json", ...(type && body && { "Content-Type": type }) },
        body,
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      return jsonError(502, request.method === "GET" ? "MuAPI couldn’t be reached." : "MuAPI’s answer never arrived. The request may have started and been charged. Look at your MuAPI account before you try again.");
    }
    // An error of MuAPI's could repeat what it was sent.
    const text = (await answer.text().catch(() => "")).replaceAll(key, "[key removed]");
    let data: unknown;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      return jsonError(answer.ok ? 502 : answer.status, "MuAPI sent an answer the studio doesn’t understand.");
    }
    if (answer.ok && request.method === "POST" && area === "v1") this.notice(path, body!, data, request);
    if (answer.ok && area === "app" && target.pathname === "/app/get_file_upload_url" && !request.headers.has("x-plain")) data = throughHere(data);
    return Response.json(data, { status: answer.status });
  }

  /** What was accepted is followed by the server like any other job, so closing the page loses nothing. */
  private notice(endpoint: string, body: ArrayBuffer, data: unknown, request: Request) {
    const { request_id, id, cost } = (typeof data === "object" && data ? data : {}) as { request_id?: unknown; id?: unknown; cost?: { amount_credits?: unknown } };
    const providerJobId = request_id ?? id;
    const studio = studioOf(request.headers.get("x-api-key"));
    if (!isStudio(studio) || typeof providerJobId !== "string" || !/^[\w.:-]{1,200}$/.test(providerJobId) || NOT_MADE.test(endpoint)) return;
    let prompt = "";
    try {
      const sent = JSON.parse(new TextDecoder().decode(body)) as { prompt?: unknown };
      if (typeof sent.prompt === "string") prompt = sent.prompt;
    } catch {}
    this.options.accepted({ studio, providerJobId, endpoint, prompt, ...(typeof cost?.amount_credits === "number" && { credits: cost.amount_credits }) });
  }

  /** Asks for something while a page is made. Null when there is no key or no answer. */
  async read(area: Area, segments: readonly string[]): Promise<unknown> {
    const answer = await this.forward(area, segments, new Request("http://localhost/"));
    return answer.ok ? answer.json() : null;
  }

  /** Where a file may be put, as MuAPI says it. */
  uploadAddress(request: Request) {
    return this.forward("app", ["get_file_upload_url"], new Request(request.url, { headers: { ...(request.headers.get("x-api-key") && { "x-api-key": request.headers.get("x-api-key")! }), "x-plain": "1" } }));
  }

  /** Hands a chosen file to the storage that MuAPI named, and to no other host. */
  async upload(request: Request): Promise<Response> {
    if (!this.options.key) return jsonError(401, "MuAPI Cloud isn’t set up, so nothing was sent.");
    const form = await request.formData().catch(() => null);
    const target = validateUploadProxyTarget(form?.get("x-proxy-target-url"));
    if (!form || !target.ok) return jsonError(400, "That upload address isn’t allowed.");
    form.delete("x-proxy-target-url");
    const kind = String(form.get("Content-Type") ?? form.get("content-type") ?? "");
    const files = [...form.values()].filter((value): value is File => typeof value !== "string");
    if (isBlockedFileType(String(form.get("key") ?? ""), kind) || files.some((file) => isBlockedFileType(file.name, file.type || kind))) return jsonError(400, "Files of that kind can’t be sent.");
    const result = await forwardUpload(target.url, form, this.options.fetch);
    return result.status === 204 ? new Response(null, { status: 204 }) : jsonError(result.status, result.error ?? "The storage service didn’t take the file.");
  }
}

/** The storage service refuses requests from a page, so the file takes the way through this server. */
function throughHere(data: unknown) {
  const { url, fields, ...rest } = (data ?? {}) as { url?: unknown; fields?: Record<string, unknown> };
  return typeof url === "string" ? { ...rest, url: UPLOAD_PATH, fields: { ...fields, "x-proxy-target-url": url } } : data;
}
