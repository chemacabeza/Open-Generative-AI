import { buildRequest, findTool as findCloudTool } from "../cloud/catalog/payloads";
import type { CloudField, CloudRequest, CloudValue, CloudValues } from "../cloud/tools";
import { wan2gpTool } from "./wan2gp/wan2gp";
import type { Uploads } from "./uploads";
import { ValidationError } from "./validation";

const MAX_TEXT = 5000;
const MAX_ENTRIES = 50;
const findTool = (id: string) => findCloudTool(id) ?? wan2gpTool(id);

/** Checks a cloud request against the catalogue. Whatever isn't in the form's own fields is refused. */
export function parseCloud(value: unknown, prompt: string, uploads: Uploads): CloudRequest {
  const { tool: id, values, files } = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  const tool = typeof id === "string" ? findTool(id) : undefined;
  if (!tool) throw new ValidationError("That cloud model isn't in the catalogue.");
  if (tool.prompt.required && !prompt) throw new ValidationError("Write a prompt first.");
  if (!tool.prompt.shown && prompt) throw new ValidationError(`${tool.name} doesn't take a prompt.`);

  const given = record(files);
  const chosen: Record<string, string[]> = {};
  for (const slot of tool.media) {
    const ids = given[slot.key] ?? [];
    if (!Array.isArray(ids) || ids.length > slot.max) throw new ValidationError(`${slot.label}: choose at most ${slot.max}.`);
    if (ids.length === 0 && slot.required) throw new ValidationError(`Choose a file for “${slot.label}”.`);
    for (const each of ids) if (uploads.find(each)?.type !== slot.type) throw new ValidationError(`The file for “${slot.label}” isn't here anymore, or is of the wrong kind. Choose it again.`);
    if (ids.length > 0) chosen[slot.key] = ids as string[];
  }
  if (Object.keys(given).some((key) => !tool.media.some((slot) => slot.key === key))) throw new ValidationError("That model doesn't take these files.");
  const checked = parseValues(tool.fields, record(values));
  return { tool: tool.id, values: checked, files: chosen };
}

const record = (value: unknown) => (typeof value === "object" && value !== null && !Array.isArray(value) ? value : {}) as Record<string, unknown>;

function parseValues(fields: readonly CloudField[], given: Record<string, unknown>): CloudValues {
  if (Object.keys(given).some((key) => !fields.some((field) => field.key === key))) throw new ValidationError("That model doesn't have one of these settings.");
  const values: CloudValues = {};
  for (const field of fields) {
    const value = parseValue(field, given[field.key]);
    if (value !== undefined) values[field.key] = value;
    else if (field.required) throw new ValidationError(`Fill in “${field.label}”.`);
  }
  return values;
}

function parseValue(field: CloudField, value: unknown): CloudValue | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const wrong = (hint: string) => new ValidationError(`“${field.label}” ${hint}.`);
  switch (field.type) {
    case "choice":
      if (!field.options!.includes(value as string)) throw wrong("isn't one of the choices");
      return value as string;
    case "switch":
      if (typeof value !== "boolean") throw wrong("must be on or off");
      return value;
    case "number":
      if (typeof value !== "number" || !Number.isFinite(value)) throw wrong("must be a number");
      if (value < (field.min ?? -Infinity) || value > (field.max ?? Infinity)) throw wrong(`must be ${field.min === undefined ? `at most ${field.max}` : field.max === undefined ? `at least ${field.min}` : `from ${field.min} to ${field.max}`}`);
      return value;
    case "text":
      if (typeof value !== "string" || value.length > MAX_TEXT) throw wrong("is too long");
      return value.trim() || undefined;
    case "list": {
      if (!Array.isArray(value) || value.length > (field.max ?? MAX_ENTRIES)) throw wrong(`takes at most ${field.max ?? MAX_ENTRIES}`);
      const list = value.flatMap((each): CloudValue[] => {
        const entry = field.plain ? parseValue({ ...field.items![0], label: field.label }, each) : parseValues(field.items!, record(each));
        return entry === undefined ? [] : [entry];
      });
      return list.length > 0 ? list : undefined;
    }
  }
}

/** The request for MuAPI, once every file has an address there. */
export function requestFor(cloud: CloudRequest, prompt: string, links: ReadonlyMap<string, string>) {
  const media = Object.fromEntries(Object.entries(cloud.files).map(([key, ids]) => {
    const urls = ids.map((id) => links.get(id)!);
    return [key, findTool(cloud.tool)!.media.find((slot) => slot.key === key)!.max > 1 || /_list$|_urls$|_files$|^reference_/.test(key) ? urls : urls[0]];
  }));
  return buildRequest(cloud.tool, prompt, cloud.values, media);
}

export const toolName = (id: string) => findTool(id)?.name ?? id;
export const toolOutput = (id: string) => findTool(id)?.output ?? "image";
