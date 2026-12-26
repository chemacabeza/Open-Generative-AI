import { downloadImage } from "./download";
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
const CHECK_TIMEOUT_MS = 20_000;
const PROVIDER_ID = /^[\w.:-]{1,200}$/;

// Failures that happen before any request bytes are sent.
const NEVER_SENT = new Set(["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH", "UND_ERR_CONNECT_TIMEOUT"]);

type Json = Record<string, unknown>;

export function createMuapiProvider(apiKey: string, baseUrl = MUAPI_URL): ImageProvider {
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

  const explain = (data: Json | null) => providerMessage(data, apiKey);

  return {
    async submit(_requestId, input) {
      let response: Response;
      try {
        response = await request(`/api/v1/${input.model}`, SUBMIT_TIMEOUT_MS, {
          prompt: input.prompt,
          aspect_ratio: input.aspectRatio,
        });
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

      const output = Array.isArray(data?.outputs) ? data.outputs[0] : undefined;
      if (typeof output !== "string") {
        throw new CheckFailed("MuAPI finished the image but sent no download link.", { giveUpAfter: 4 });
      }
      return {
        state: "completed",
        costCredits: credits(data),
        load: () => downloadImage(output, loopback ? base.origin : null),
      };
    },
  };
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
