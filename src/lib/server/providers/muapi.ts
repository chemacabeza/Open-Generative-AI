import { readFile } from "node:fs/promises";
import { requestFor } from "../cloud";
import type { Uploads } from "../uploads";
import { downloadImage, LARGE } from "./download";
import { CheckFailed, SubmitRejected, SubmitUncertain, type ImageProvider } from "./types";

/*
 * Contract, checked on 2026-12-26 against https://muapi.ai/docs/api-reference
 * and https://api.muapi.ai/openapi.json:
 *   POST /api/v1/{model}                       -> { request_id, status, cost }
 *   GET  /api/v1/predictions/{request_id}/result -> { status, outputs: [url], error, cost }
 *   Both use the x-api-key header. Statuses: queued, pending, processing,
 *   completed, failed, cancelled.
 * No idempotency key or lookup by client ID is documented for generation, so
 * findByRequestId is left out and an uncertain submission stays unconfirmed.
 */
export const MUAPI_URL = "https://api.muapi.ai";

const SUBMIT_TIMEOUT_MS = 60_000;
const UPLOAD_TIMEOUT_MS = 5 * 60_000;
const CHECK_TIMEOUT_MS = 20_000;
const PROVIDER_ID = /^[\w.:-]{1,200}$/;

// Failures that happen before any request bytes are sent.
const NEVER_SENT = new Set(["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH", "UND_ERR_CONNECT_TIMEOUT"]);

type Json = Record<string, unknown>;

export function createMuapiProvider(apiKey: string, baseUrl = MUAPI_URL, uploads?: Uploads): ImageProvider {
  const base = new URL(baseUrl);
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(base.hostname);
  if (base.protocol !== "https:" && !loopback) throw new Error("MUAPI_BASE_URL must use HTTPS");

  const request = (path: string, timeout: number, body?: Json) =>
    fetch(new URL(path, base), {
      method: body ? "POST" : "GET",
      headers: { "x-api-key": apiKey, ...(body && { "Content-Type": "application/json" }) },
      body: body && JSON.stringify(body),
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(timeout),
    });

  /** Hands over the chosen files. Making them available there starts nothing and costs nothing. */
  const hand = async (ids: readonly string[]) => {
    const links = new Map<string, string>();
    for (const id of ids) {
      if (links.has(id)) continue;
      const file = uploads?.find(id);
      if (!file) throw new SubmitRejected("A chosen file isn't here anymore, so nothing was sent. Choose it again.");
      const form = new FormData();
      form.set("file", new Blob([new Uint8Array(await readFile(file.path))], { type: file.mime }), `input.${file.ext}`); // never the user's own file name
      const response = await fetch(new URL("/api/v1/upload_file", base), { method: "POST", headers: { "x-api-key": apiKey }, body: form, redirect: "error", signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS) }).catch(() => null);
      const data = response && (await readJson(response));
      if (!response?.ok) throw new SubmitRejected(response ? `MuAPI didn't take a chosen file, so nothing was started or charged${explain(data)}` : "A chosen file couldn't be sent to MuAPI, so nothing was started or charged.");
      const link = data?.url ?? data?.file_url ?? (data?.data as Json | undefined)?.url;
      if (typeof link !== "string" || !/^https:\/\//.test(link) && !loopback) throw new SubmitRejected("MuAPI gave no usable address for a chosen file, so nothing was started or charged.");
      links.set(id, link);
    }
    return links;
  };

  const explain = (data: Json | null) => providerMessage(data, apiKey);

  return {
    async submit(_requestId, input) {
      const { cloud } = input;
      const { endpoint, payload } = cloud
        ? requestFor(cloud, input.prompt, await hand(Object.values(cloud.files).flat()))
        : { endpoint: input.model, payload: { prompt: input.prompt, aspect_ratio: input.aspectRatio } };
      let response: Response;
      try {
        response = await request(`/api/v1/${endpoint}`, SUBMIT_TIMEOUT_MS, payload);
      } catch (error) {
        if (NEVER_SENT.has(errorCode(error))) {
          throw new SubmitRejected("MuAPI couldn't be reached, so the request was never sent. Nothing was charged.");
        }
        throw new SubmitUncertain("No answer from MuAPI");
      }

      // 408 and 5xx can arrive after the job was accepted, so they prove nothing.
      if (response.status >= 400 && response.status < 500 && response.status !== 408) {
        throw new SubmitRejected(rejection(response.status, explain(await readJson(response))));
      }
      const data = response.ok ? await readJson(response) : null;
      const providerJobId = data?.request_id ?? data?.id;
      if (typeof providerJobId !== "string" || !PROVIDER_ID.test(providerJobId)) {
        throw new SubmitUncertain("MuAPI's answer had no usable request ID");
      }
      return { providerJobId, costCredits: credits(data) };
    },

    async check(providerJobId) {
      let response: Response;
      try {
        response = await request(`/api/v1/predictions/${encodeURIComponent(providerJobId)}/result`, CHECK_TIMEOUT_MS);
      } catch {
        throw new CheckFailed("MuAPI couldn't be reached.");
      }
      const data = await readJson(response);
      const status = typeof data?.status === "string" ? data.status.toLowerCase() : "";

      if (status === "failed" || status === "cancelled") {
        const refunded = (data?.cost as Json | undefined)?.refunded === true ? " The charge was refunded." : "";
        const verb = status === "failed" ? "MuAPI couldn't make this image" : "MuAPI cancelled this image";
        return { state: "failed", message: `${verb}${explain(data)}${refunded}` };
      }
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          throw new CheckFailed("MuAPI didn't accept the API key. Check MUAPI_API_KEY and restart the studio.");
        }
        if (response.status === 404) {
          throw new CheckFailed("MuAPI doesn't recognize this image's request ID.", { giveUpAfter: 5 });
        }
        throw new CheckFailed(response.status === 429 ? "MuAPI is limiting requests." : `MuAPI had a problem (error ${response.status}).`, {
          retryAfterMs: Number(response.headers.get("retry-after")) * 1000 || undefined,
        });
      }
      if (status === "queued" || status === "pending") return { state: "queued" };
      if (status === "processing") return { state: "processing" };
      if (status !== "completed") throw new CheckFailed("MuAPI sent an answer the studio doesn't understand.");

      const [output, ...others] = resultLinks(data!);
      if (output === undefined) {
        throw new CheckFailed("MuAPI finished the image but sent no download link.", { giveUpAfter: 4 });
      }
      return {
        state: "completed",
        costCredits: credits(data),
        load: () => downloadImage(output, loopback ? base.origin : null, LARGE),
        more: others.map((link) => () => downloadImage(link, loopback ? base.origin : null, LARGE)),
      };
    },
  };
}

const MAX_RESULTS = 20;

/** Most models answer with a list of links. Some name them differently, or wrap each one. */
function resultLinks(data: Json): string[] {
  const wrapped = data.output as Json | undefined;
  const found = [data.outputs, data.images, wrapped?.images, wrapped?.url, data.url].find((each) => (Array.isArray(each) ? each.length > 0 : typeof each === "string"));
  const links = (Array.isArray(found) ? found : [found]).map((each) => (typeof each === "string" ? each : (each as Json | undefined)?.url));
  return [...new Set(links.filter((each): each is string => typeof each === "string" && each !== ""))].slice(0, MAX_RESULTS);
}

/** Credits left on the account, or null if MuAPI doesn't say. */
export async function readBalance(apiKey: string, baseUrl = MUAPI_URL): Promise<number | null> {
  const response = await fetch(new URL("/api/v1/account/balance", baseUrl), { headers: { "x-api-key": apiKey }, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(CHECK_TIMEOUT_MS) }).catch(() => null);
  const data = response?.ok ? await readJson(response) : null;
  const found = Number(data?.balance ?? data?.credits ?? NaN);
  return Number.isFinite(found) ? found : null;
}

function rejection(status: number, detail: string) {
  if (status === 401 || status === 403) return "MuAPI didn't accept the API key. Check MUAPI_API_KEY and restart the studio.";
  if (status === 402) return "Your MuAPI account doesn't have enough credits. Top it up, then try again.";
  if (status === 429) return "MuAPI is limiting requests right now. Wait a minute, then try again.";
  return `MuAPI rejected this request${detail}`;
}

/** The provider's own explanation, shortened and with the key removed. Starts with ": " or is ".". */
function providerMessage(data: Json | null, apiKey: string) {
  const detail = data?.detail;
  const found = [data?.error, (data?.error as Json | null)?.message, detail, Array.isArray(detail) ? detail[0]?.msg : null, data?.message]
    .find((value): value is string => typeof value === "string" && value.trim() !== "");
  if (!found) return ".";
  const clean = found.replaceAll(apiKey, "[key removed]").replace(/\s+/g, " ").trim().slice(0, 240);
  return `: ${clean}${/[.!?]$/.test(clean) ? "" : "."}`;
}

function credits(data: Json | null) {
  const amount = (data?.cost as Json | undefined)?.amount_credits;
  return typeof amount === "number" && Number.isFinite(amount) ? amount : undefined;
}

async function readJson(response: Response): Promise<Json | null> {
  try {
    const data: unknown = await response.json();
    return typeof data === "object" && data !== null && !Array.isArray(data) ? (data as Json) : null;
  } catch {
    return null;
  }
}

function errorCode(error: unknown): string {
  const cause = (error as { cause?: { code?: string; errors?: { code?: string }[] } } | null)?.cause;
  return cause?.code ?? cause?.errors?.[0]?.code ?? "";
}
