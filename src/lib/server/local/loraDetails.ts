import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from "node:fs";
import path from "node:path";
import { readHeader } from "./checkpoint";

/** What people see about an adapter. None of it decides how the adapter is used. */
export interface LoraDetails {
  words: string[];
  /** A picture next to the file. */
  preview: string | null;
}

const PREVIEWS = [".preview.png", ".preview.jpg", ".preview.jpeg", ".preview.webp", ".png", ".jpg", ".jpeg", ".webp"];
const NOTES = [".civitai.info", ".civitai.json", ".json", ".safetensors.json", ".metadata.json"];
const MAX_NOTE = 2 * 1024 * 1024;
export const MAX_PREVIEW = 30 * 1024 * 1024;

/** The name that a picture or notes share with their adapter, or null for any other file. */
export const stemOf = (name: string) => /^(.+?)(?:(?:\.preview)?\.(?:png|jpe?g|webp)|(?:\.civitai|\.metadata|\.safetensors)?\.json|\.civitai\.info)$/i.exec(name)?.[1] ?? null;

/** Reads a regular file of a sensible size. Never follows a link. */
export function readSmall(file: string, limit: number): Buffer | null {
  let fd: number;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return null;
  }
  try {
    const stat = fstatSync(fd);
    return stat.isFile() && stat.size <= limit ? readFileSync(fd) : null;
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

const isFile = (file: string) => {
  try {
    return lstatSync(file).isFile();
  } catch {
    return false;
  }
};

/** Words from a list, or from text with commas. Engine tags are left out, because prompts can't contain them. */
function wordsOf(value: unknown): string[] {
  const all = typeof value === "string" ? value.split(",") : Array.isArray(value) ? value : [];
  const clean = all.slice(0, 64).flatMap((each: unknown) => (typeof each === "string" ? [each.replace(/\s+/g, " ").trim().slice(0, 200)] : []));
  return [...new Set(clean)].filter((word) => word && !/[<>]/.test(word));
}

function notesOf(stem: string): Record<string, unknown> {
  for (const extension of NOTES) {
    const text = readSmall(stem + extension, MAX_NOTE);
    if (!text) continue;
    try {
      const notes: unknown = JSON.parse(text.toString("utf8").replace(/^\uFEFF/, ""));
      if (typeof notes === "object" && notes !== null && !Array.isArray(notes)) return notes as Record<string, unknown>;
    } catch {
      // Not notes after all.
    }
  }
  return {};
}

export function detailsOf(file: string, metadata: Record<string, unknown> = readHeader(file).header.metadata): LoraDetails {
  const stem = file.slice(0, file.length - path.extname(file).length);
  const notes = notesOf(stem);
  const sources = [notes.trainedWords, notes["activation text"], notes.triggerWords, metadata["modelspec.trigger_phrase"], metadata.ss_trigger_words];
  return {
    words: sources.map(wordsOf).find((words) => words.length > 0) ?? [],
    preview: PREVIEWS.map((extension) => stem + extension).find(isFile) ?? null,
  };
}
