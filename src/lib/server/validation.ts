import { createHash } from "node:crypto";
import type { JobInput } from "../jobs";
import { findModel, MAX_PROMPT_LENGTH } from "../models";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export class ValidationError extends Error {}

export const isRequestId = (value: unknown): value is string => typeof value === "string" && UUID.test(value);

export function parseCreateRequest(body: unknown): { id: string; input: JobInput } {
  if (typeof body !== "object" || body === null) throw new ValidationError("Send the request as a JSON object.");
  const { requestId, mode, model, prompt, aspectRatio } = body as Record<string, unknown>;
  if (!isRequestId(requestId)) throw new ValidationError("The request ID is missing or malformed.");
  if (mode !== "demo" && mode !== "live") throw new ValidationError("Choose Demo or Live mode.");
  if (typeof prompt !== "string" || !prompt.trim()) throw new ValidationError("Write a prompt first.");
  if (prompt.trim().length > MAX_PROMPT_LENGTH) {
    throw new ValidationError(`Keep the prompt under ${MAX_PROMPT_LENGTH} characters.`);
  }
  const info = typeof model === "string" ? findModel(model) : undefined;
  if (!info || info.mode !== mode) throw new ValidationError("That model isn't available in this mode.");
  if (typeof aspectRatio !== "string" || !info.ratios.includes(aspectRatio)) {
    throw new ValidationError(`${info.label} doesn't support that aspect ratio.`);
  }
  return { id: requestId, input: { mode, model: info.id, prompt: prompt.trim(), aspectRatio } };
}

export function hashInput(input: JobInput) {
  return createHash("sha256")
    .update(JSON.stringify([input.mode, input.model, input.prompt, input.aspectRatio]))
    .digest("hex");
}
