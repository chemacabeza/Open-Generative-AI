import { createHash } from "node:crypto";
import { KnownError } from "./errors";
import type { CloudRequest } from "../cloud/tools";
import type { JobInput } from "../jobs";
import { findModel, LOCAL_LIMITS, LORA_LIMITS, MAX_PROMPT_LENGTH, PRESETS, SCENE_TRIES, settingsFor, type AppliedLora, type FacePass, type LocalEdit, type LocalSettings, type MixPerson, type ModelInfo } from "../models";
import { MOST_PASSES, readMix } from "../mixer";
import { isWan2gp } from "../wan2gp";
import { readRegenerated } from "../regenerate";
import { readLook, readReference } from "../women";

/** The IDs that Women Studio makes. */
export const WOMAN = /^(civitai|training|lora|created)-[a-z0-9-]{1,80}$/;
const MAX_CLOUD_PROMPT = 5000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export class ValidationError extends KnownError {}

export const isRequestId = (value: unknown): value is string => typeof value === "string" && UUID.test(value);

export function parseCreateRequest(
  body: unknown,
  find: (id: string) => ModelInfo | undefined = findModel,
  readCloud?: (value: unknown, prompt: string) => CloudRequest,
): { id: string; input: JobInput; modelName: string | null } {
  if (typeof body !== "object" || body === null) throw new ValidationError("Send the request as a JSON object.");
  const { requestId, mode, model, prompt, aspectRatio, settings, cloud, woman } = body as Record<string, unknown>;
  if (!isRequestId(requestId)) throw new ValidationError("The request ID is missing or malformed.");
  if (mode !== "demo" && mode !== "local" && mode !== "live") throw new ValidationError("Choose Demo, Local AI or MuAPI Cloud.");
  if (cloud !== undefined && cloud !== null) {
    if (mode === "demo" || !readCloud) throw new ValidationError("Cloud models need MuAPI Cloud.");
    if (typeof prompt !== "string" || prompt.trim().length > MAX_CLOUD_PROMPT) throw new ValidationError(`Keep the prompt under ${MAX_CLOUD_PROMPT} characters.`);
    const request = readCloud(cloud, prompt.trim());
    if (isWan2gp(request.tool) !== (mode === "local")) throw new ValidationError(mode === "local" ? "That model needs MuAPI Cloud." : "That model only runs on your own computer.");
    const ratio = request.values.aspect_ratio;
    // A paid service only makes pictures of her from a photograph that was chosen for it.
    const shows = readWoman(woman);
    if (shows && !shows.regenerated) throw new ValidationError("Women Studio only makes pictures on this computer.");
    return { id: requestId, input: { mode, model: request.tool, prompt: prompt.trim(), aspectRatio: typeof ratio === "string" ? ratio : "", cloud: request, ...(shows && { woman: shows }) }, modelName: null };
  }
  if (typeof prompt !== "string" || !prompt.trim()) throw new ValidationError("Write a prompt first.");
  if (prompt.trim().length > MAX_PROMPT_LENGTH) {
    throw new ValidationError(`Keep the prompt under ${MAX_PROMPT_LENGTH} characters.`);
  }
  const info = typeof model === "string" ? find(model) : undefined;
  if (!info || info.mode !== mode) throw new ValidationError("That model isn't available in this mode.");
  if (typeof aspectRatio !== "string" || !info.ratios.includes(aspectRatio)) {
    throw new ValidationError(`${info.label} doesn't support that aspect ratio.`);
  }
  const input: JobInput = { mode, model: info.id, prompt: prompt.trim(), aspectRatio };
  if (mode === "local") input.settings = parseSettings(settings, info);
  const shows = readWoman(woman);
  if (shows && mode !== "local") throw new ValidationError("Women Studio only makes pictures on this computer.");
  if (shows) input.woman = shows;
  return { id: requestId, input, modelName: mode === "local" ? info.label : null };
}

function readWoman(value: unknown): JobInput["woman"] | null {
  if (value === undefined || value === null) return null;
  const { id, look, reference, regenerated } = value as Record<string, unknown>;
  if (typeof id !== "string" || !WOMAN.test(id)) throw new ValidationError("Women Studio doesn't know her.");
  const from = readReference(reference);
  const again = regenerated === undefined ? null : readRegenerated(regenerated);
  if (regenerated !== undefined && !again) throw new ValidationError("Choose the photograph to regenerate first.");
  return { id, look: readLook(look), ...(from && { reference: from }), ...(again && { regenerated: again }) };
}

function parseSettings(value: unknown, { variant = "standard" }: ModelInfo): LocalSettings {
  const { negativePrompt, steps, guidance, seed, sampler, loras, edit, people, tries, mono, mixer, face } = { ...settingsFor(variant), ...(value as Partial<Record<keyof LocalSettings, unknown>> | null) };
  const within = (name: keyof typeof LOCAL_LIMITS, number: unknown, whole: boolean): number => {
    const [low, high] = LOCAL_LIMITS[name];
    if (typeof number !== "number" || !(number >= low && number <= high) || (whole && !Number.isInteger(number))) {
      throw new ValidationError(`Choose a ${name === "steps" ? "number of steps" : name} from ${low} to ${high}.`);
    }
    return number;
  };
  if (typeof negativePrompt !== "string" || negativePrompt.length > MAX_PROMPT_LENGTH) throw new ValidationError("The list of things to avoid is too long.");
  if (!PRESETS[variant].samplers.some((known) => known === sampler)) throw new ValidationError("That sampler doesn't work with this model.");
  const applied = parseLoras(loras);
  const passes = parsePeople(people, applied);
  return {
    ...(applied.length > 0 && { loras: applied }),
    sampler: sampler as string,
    negativePrompt: negativePrompt.trim(),
    steps: within("steps", steps, true),
    guidance: within("guidance", guidance, false),
    seed: seed === null ? null : within("seed", seed, true),
    ...(edit !== undefined && edit !== null && { edit: parseEdit(edit, within) }),
    ...(passes.length > 0 && { people: passes }),
    ...(passes.length > 1 && tries !== undefined && tries !== null && { tries: parseTries(tries) }),
    ...(mono === true && { mono: true as const }),
    ...(mixer !== undefined && mixer !== null && { mixer: readMix(mixer) }),
    ...(face !== undefined && face !== null && passes.length === 0 && !(edit as LocalEdit | null | undefined)?.mask && { face: parseFace(face) }),
  };
}

function parseTries(value: unknown): number {
  if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > SCENE_TRIES.most) throw new ValidationError(`Choose from 1 to ${SCENE_TRIES.most} scenes.`);
  return value as number;
}

/** Several people with a LoRA each, and never the same one twice. */
function parsePeople(value: unknown, loras: readonly AppliedLora[]): MixPerson[] {
  if (value === undefined || value === null) return [];
  const known = (sha256: unknown): sha256 is string => loras.some((each) => each.sha256 === sha256);
  const text = (each: unknown) => typeof each === "string" && each.trim() !== "" && each.length <= MAX_PROMPT_LENGTH;
  if (!Array.isArray(value) || value.length < 1 || value.length > MOST_PASSES) throw new ValidationError(`High Quality Mode is for 1 to ${MOST_PASSES} people.`);
  const people = (value as Partial<MixPerson>[]).map((each) => {
    if (!known(each?.lora) || typeof each.name !== "string" || !text(each.prompt) || !text(each.face) || !Array.isArray(each.extras) || !each.extras.every(known)) throw new ValidationError("The list of people is malformed.");
    return { lora: each.lora, name: each.name.slice(0, 60), prompt: each.prompt!.trim(), face: each.face!.trim(), extras: [...each.extras] };
  });
  if (new Set(people.map(({ lora }) => lora)).size < people.length) throw new ValidationError("The same character can't be in the picture twice.");
  return people;
}

function parseFace(value: unknown): FacePass {
  const { prompt, negative, who, seed, keep, from } = (typeof value === "object" ? value : {}) as Partial<Record<keyof FacePass, unknown>>;
  const text = (each: unknown): each is string => typeof each === "string" && each.length <= MAX_PROMPT_LENGTH;
  if (!text(prompt) || !prompt.trim() || !text(negative) || !text(who) || (from !== undefined && !isRequestId(from)) || !(seed === null || (Number.isInteger(seed) && (seed as number) >= 0 && (seed as number) < 2 ** 32))) throw new ValidationError("The words for her face are malformed.");
  return { prompt: prompt.trim(), negative: negative.trim(), who, seed: seed as number | null, keep: keep === true, ...(from !== undefined && { from: from as string }) };
}

/** The shape only. The local library checks the pictures. */
function parseEdit(value: unknown, within: (name: "strength", number: unknown, whole: boolean) => number): LocalEdit {
  const { image, mask, strength } = (typeof value === "object" ? value : {}) as Partial<Record<keyof LocalEdit, unknown>>;
  if (!isRequestId(image) || (mask !== undefined && !isRequestId(mask))) throw new ValidationError("Choose the picture to change first.");
  return { image, ...(mask !== undefined && { mask: mask as string }), strength: within("strength", strength, false) };
}

/** The shape only. Whether the files exist and fit is checked against the library. */
export function parseLoras(value: unknown): AppliedLora[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 100) throw new ValidationError("The list of LoRAs is malformed.");
  const applied = (value as Partial<AppliedLora>[]).filter((each) => each?.enabled !== false);
  if (applied.length > LORA_LIMITS.count) throw new ValidationError(`Use at most ${LORA_LIMITS.count} LoRAs at a time.`);
  const [low, high] = LORA_LIMITS.strength;
  const id = (number: unknown) => (Number.isSafeInteger(number) && (number as number) > 0 ? (number as number) : null);
  return applied.map((each) => {
    if (typeof each?.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(each.sha256) || typeof each.name !== "string") throw new ValidationError("The list of LoRAs is malformed.");
    if (typeof each.strength !== "number" || !(each.strength >= low && each.strength <= high)) throw new ValidationError(`Choose a strength from ${low} to ${high} for ${each.name.slice(0, 80)}.`);
    return { sha256: each.sha256, name: each.name.slice(0, 100), strength: each.strength, modelId: id(each.modelId), versionId: id(each.versionId), versionName: typeof each.versionName === "string" ? each.versionName.slice(0, 100) : null };
  });
}

export function hashInput(input: JobInput) {
  return createHash("sha256")
    .update(JSON.stringify([input.mode, input.model, input.prompt, input.aspectRatio, ...(input.settings ? [input.settings] : []), ...(input.cloud ? [input.cloud] : [])]))
    .digest("hex");
}
