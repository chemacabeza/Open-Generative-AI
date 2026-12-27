import type { AppliedLora, LocalLora, LoraSort } from "./models";

const text = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const byPath = (a: string, b: string) => text.compare(a, b) || (a < b ? -1 : Number(a > b));

/** A path below the scanned folder that contains it, or the whole path. */
export function relativePath(file: string, folders: readonly { path: string }[]) {
  const inside = folders.map(({ path }) => `${path}/`).filter((folder) => file.startsWith(folder));
  return file.slice(Math.max(0, ...inside.map((folder) => folder.length)));
}

/** A sorted copy. Equal ones are ordered by relative path, always the same way. */
export function sortLoras<T extends LocalLora>(loras: readonly T[], sort: LoraSort, folders: readonly { path: string }[]): T[] {
  const order: Record<LoraSort, (a: T, b: T) => number> = {
    name: (a, b) => text.compare(a.name, b.name),
    "name-desc": (a, b) => text.compare(b.name, a.name),
    newest: (a, b) => b.modified - a.modified,
    largest: (a, b) => b.size - a.size,
  };
  const paths = new Map(loras.map((lora) => [lora, relativePath(lora.path, folders)]));
  return [...loras].sort((a, b) => order[sort](a, b) || byPath(paths.get(a)!, paths.get(b)!) || byPath(a.path, b.path));
}

const fileName = (path: string) => path.split("/").at(-1)!.replace(/\.[^.]+$/, "");

export interface CopyFormat {
  id: "names" | "paths" | "words" | "tags";
  label: string;
  /** Null when it isn't available. "why" then says so. */
  text: string | null;
  why: string | null;
}

/** What can be copied from a mix, for use in other programs. LoRAs that are off are left out. */
export function copyFormats(mix: readonly AppliedLora[], known: readonly LocalLora[], wordsOf: (lora: LocalLora) => readonly string[]): CopyFormat[] {
  const used = mix.filter(({ enabled }) => enabled !== false).map((lora) => ({ lora, file: known.find(({ sha256 }) => sha256 === lora.sha256) }));
  const strength = ({ strength }: AppliedLora) => String(Number(strength.toFixed(2)));
  const nothing = used.length === 0 ? "No LoRA in the mix is on." : null;
  const lost = nothing ?? (used.some(({ file }) => !file) ? "A LoRA’s file is missing from this computer." : null);
  const files = used.flatMap(({ file }) => (file ? [file] : []));
  const words = [...new Set(files.flatMap(wordsOf))];

  // Other programs find a LoRA by its file name alone. Identical copies are the same LoRA.
  const named = new Map<string, Set<string>>();
  for (const { sha256, path, copies } of known) {
    for (const each of [path, ...copies]) {
      const name = fileName(each).toLowerCase();
      named.set(name, (named.get(name) ?? new Set()).add(sha256));
    }
  }
  const shared = files.find(({ path }) => named.get(fileName(path).toLowerCase())!.size > 1);
  const odd = files.find(({ path }) => /[<>:]/.test(fileName(path)));

  const format = (id: CopyFormat["id"], label: string, why: string | null, make: () => string): CopyFormat => ({ id, label, why, text: why ? null : make() });
  return [
    format("names", "Names and strengths", nothing, () => used.map(({ lora }) => `${[lora.name, lora.versionName].filter(Boolean).join(" ")}: ${strength(lora)}`).join("\n")),
    format("paths", "File paths", lost, () => files.map(({ path }) => path).join("\n")),
    format("words", "Trigger words", nothing ?? (words.length === 0 ? "No trigger words are known for this mix." : null), () => words.join(", ")),
    format("tags", "LoRA tags", lost ?? (shared ? `Several different files are named “${fileName(shared.path)}”, so a tag wouldn’t say which one.` : odd ? `The file name “${fileName(odd.path)}” can’t be used in a tag.` : null), () => used.map(({ lora, file }) => `<lora:${fileName(file!.path)}:${strength(lora)}>`).join(" ")),
  ];
}
