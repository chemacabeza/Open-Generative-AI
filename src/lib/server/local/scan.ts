import { accessSync, constants, existsSync, mkdirSync, readdirSync, realpathSync, statSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import type { Family, FoundModel, Variant } from "../../models";
import { describeAdapter, isAdapter, type Adapter } from "./adapter";
import { classify, FLUX_PARTS, ModelError, readHeader, type Description, type FluxPart } from "./checkpoint";
import { isDisconnected } from "./drives";
import { looksSame } from "./hashes";
import { detailsOf, stemOf } from "./loraDetails";
import type { ScannedLora } from "./loras";
import type { ModelRegistry, Parts } from "./registry";

/** Where other image programs keep checkpoints and adapters, inside the home folder. */
const FOLDERS = [
  "Fooocus/models",
  "Fooocus/LoRAs",
  "ComfyUI/models/checkpoints",
  "ComfyUI/models/loras",
  "stable-diffusion-webui/models/Stable-diffusion",
  "stable-diffusion-webui/models/Lora",
  "stable-diffusion-webui-forge/models/Stable-diffusion",
  "stable-diffusion-webui-forge/models/Lora",
];
const MAX_DEPTH = 5;
const MAX_FILES = 1000;

interface Found {
  path: string;
  name: string;
  size: number;
  role: Description["role"] | null;
  family: Family | null;
  variant: Variant;
  problem: string | null;
  copies: string[];
}

/**
 * Looks for models in known folders and the ones the user added. The page can
 * only pick a file from the last scan, by its number there.
 */
export class ModelScan {
  private found: Found[] | null = null;
  private loras: ScannedLora[] = [];

  constructor(
    private readonly registry: ModelRegistry,
    private readonly home: string,
    /** Where to look for LoRAs until the user adds a folder. */
    private readonly loraFolder: string | null = null,
    /** Where checkpoints go until the user chooses a folder. */
    private readonly modelFolder: string | null = null,
  ) {}

  /** Null until the first scan. */
  view(): FoundModel[] | null {
    const known = (file: string) => this.registry.known(file) !== undefined;
    return this.found && this.found.map(({ role, ...each }, id) => ({ id, ...each, family: role === "checkpoint" || role === "flux" ? each.family : null, added: known(each.path) || each.copies.some(known) }));
  }

  /** Files of this size in the folders, as they are now. The numbers of the last scan stay valid. */
  ofSize(size: number) {
    return [...this.files()].filter((file) => safely(() => statSync(file).size === size));
  }

  /** The same for every size at once. */
  sizes() {
    const sizes = new Map<number, string[]>();
    for (const file of this.files()) {
      const size = safely(() => statSync(file).size);
      if (size !== undefined) sizes.set(size, [...(sizes.get(size) ?? []), file]);
    }
    return sizes;
  }

  folders() {
    const custom = this.registry.folders;
    const suggested = this.modelFolder && existsSync(this.modelFolder) ? [real(this.modelFolder)] : [];
    const checkpoints = this.registry.checkpoints ? [this.registry.checkpoints.path] : suggested;
    const chosen = [...checkpoints, this.registry.downloads, ...(custom.length === 0 && this.loraFolder ? [real(this.loraFolder)] : [])];
    const usual = FOLDERS.map((folder) => path.join(/* turbopackIgnore: true */ this.home, folder));
    return [
      ...[...new Set([this.registry.folder, ...chosen, ...usual])].filter((folder) => !custom.includes(folder)).map((folder) => ({ path: folder, custom: false, missing: chosen.includes(folder) && !existsSync(folder) })),
      ...custom.map((folder) => ({ path: folder, custom: true, missing: !existsSync(folder) })),
    ];
  }

  /** Adapters are kept apart: they are found by their content, not by a number. */
  adapters(): ScannedLora[] {
    return this.loras;
  }

  private files() {
    const files = new Set<string>();
    for (const { path: folder } of this.folders()) collect(folder, MAX_DEPTH, files);
    return files;
  }

  /** Looks for adapters only. The numbers of the last scan stay valid, in case the page shows them. */
  refreshAdapters() {
    this.loras = [...this.files()].map(describe).filter((seen): seen is ScannedLora & Adapter => "kind" in seen);
  }

  /** Names, sizes and times of what a refresh would read, without opening any file. */
  async snapshot() {
    const seen = new Map<string, string>();
    for (const { path: folder } of this.folders()) await survey(folder, MAX_DEPTH, seen);
    return seen;
  }

  run() {
    const files = this.files();
    const found: Found[] = [];
    this.loras = [];
    for (const file of files) {
      const seen = describe(file);
      if ("kind" in seen) {
        this.loras.push(seen);
        continue;
      }
      const twin = found.find((each) => each.problem === null && safely(() => looksSame(each.path, file)));
      if (!twin) found.push(seen);
      else if (this.registry.known(file) && !this.registry.known(twin.path)) {
        twin.copies.push(twin.path); // show the one that is in use
        twin.path = file;
      } else twin.copies.push(file);
    }
    const parts = componentsIn(found);
    for (const each of found) {
      if (each.role === "flux") {
        const missing = (Object.keys(FLUX_PARTS) as FluxPart[]).filter((part) => !parts[part]);
        if (missing.length > 0) each.problem = `This is only FLUX's diffusion model. It also needs ${missing.map((part) => FLUX_PARTS[part]).join(", ")}.`;
      } else if (each.role && each.role !== "checkpoint") each.problem = `This is ${FLUX_PARTS[each.role]}, which a FLUX diffusion model uses.`;
    }
    this.found = found.sort((a, b) => Number(a.problem !== null) - Number(b.problem !== null) || a.name.localeCompare(b.name));
  }

  components(): Partial<Parts> {
    return componentsIn(this.found ?? []);
  }

  /** The path of one result of the last scan. */
  file(id: unknown) {
    const chosen = typeof id === "number" ? this.found?.[id] : undefined;
    if (!chosen) throw new ModelError("That model isn't in the last scan. Scan again.");
    return [chosen.path, ...chosen.copies].find((file) => this.registry.known(file)) ?? chosen.path;
  }
}

function componentsIn(found: Found[]): Partial<Parts> {
  return Object.fromEntries((Object.keys(FLUX_PARTS) as FluxPart[]).flatMap((part) => found.filter(({ role }) => role === part).slice(0, 1).map((each) => [part, each.path])));
}

const SUGGEST_DEPTH = 5;
const SUGGEST_FOLDERS = 20_000;

/** Looks through the home folder for ones named like "LoRAs". Reads names only, and opens no file. */
export async function suggestFolders(home: string) {
  const suggested: { path: string; files: number }[] = [];
  let level = [home];
  let seen = 0;
  for (let depth = 0; depth < SUGGEST_DEPTH && level.length > 0; depth++) {
    const next: string[] = [];
    for (const folder of level) {
      if (++seen > SUGGEST_FOLDERS) return suggested;
      const entries = await readdir(/* turbopackIgnore: true */ folder, { withFileTypes: true }).catch(() => []);
      if (/^loras?$/i.test(path.basename(folder))) {
        const files = entries.filter((entry) => entry.isFile() && /\.safetensors$/i.test(entry.name)).length;
        if (files > 0) suggested.push({ path: folder, files });
      }
      for (const entry of entries) if (entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== "node_modules") next.push(path.join(folder, entry.name));
    }
    level = next;
  }
  return suggested;
}

/** Creates a folder for downloads, but never in place of a drive that isn't connected. */
function createFolder(folder: string) {
  if (isDisconnected(folder)) throw new ModelError("That drive isn't connected. Connect it, or choose another folder.");
  mkdirSync(folder, { recursive: true });
}

/** Checks a folder the user typed or picked, and answers with its real path. One for writing is created if needed. */
export function checkFolder(chosen: unknown, home: string, write = false) {
  if (typeof chosen !== "string" || !chosen.trim()) throw new ModelError("Type the folder's full path, such as /media/drive/models.");
  const typed = path.normalize(chosen.trim().replace(/^~(?=\/|$)/, home));
  if (!path.isAbsolute(typed)) throw new ModelError("Type the folder's full path, starting with /.");
  try {
    if (write && !existsSync(typed)) createFolder(typed);
    const folder = realpathSync(typed);
    if (!statSync(folder).isDirectory()) throw new ModelError("That's a file. Choose the folder that contains it.");
    accessSync(folder, constants.R_OK | constants.X_OK | (write ? constants.W_OK : 0));
    return folder;
  } catch (error) {
    if (error instanceof ModelError) throw error;
    throw new ModelError((error as NodeJS.ErrnoException).code === "ENOENT" ? "That folder doesn't exist." : `You don't have permission to ${write ? "save files in" : "read"} that folder.`);
  }
}

function safely<T>(work: () => T): T | undefined {
  try {
    return work();
  } catch {
    return undefined; // the file went away
  }
}

/** Files are listed by their real paths, so folders have to be too. */
const real = (folder: string) => safely(() => realpathSync(folder)) ?? folder;

/** Real paths, so a file reached through two folders or a link is listed once. */
function collect(folder: string, depth: number, files: Set<string>) {
  const entries = safely(() => readdirSync(folder, { withFileTypes: true })) ?? [];
  for (const entry of entries) {
    if (files.size >= MAX_FILES) return;
    if (entry.name.startsWith(".")) continue;
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) {
      if (depth > 1) collect(full, depth - 1, files);
    } else if (path.extname(entry.name).toLowerCase() === ".safetensors") {
      const file = safely(() => realpathSync(full)); // a link may lead nowhere
      if (file) files.add(file);
    }
  }
}

/** Like collect, with the pictures and notes next to the adapters. Hidden and .part files are unfinished. */
async function survey(folder: string, depth: number, seen: Map<string, string>) {
  const entries = await readdir(/* turbopackIgnore: true */ folder, { withFileTypes: true }).catch(() => []);
  const visible = entries.filter(({ name }) => !name.startsWith("."));
  const isModel = (name: string) => path.extname(name).toLowerCase() === ".safetensors";
  const stems = new Set(visible.flatMap(({ name }) => (isModel(name) ? [path.basename(name, path.extname(name))] : [])));
  for (const entry of visible) {
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) {
      if (depth > 1) await survey(full, depth - 1, seen);
    } else if (seen.size < 3 * MAX_FILES && (isModel(entry.name) || stems.has(stemOf(entry.name) ?? ""))) {
      const found = await stat(full).catch(() => null);
      if (found?.isFile()) seen.set(full, `${found.dev}:${found.ino}:${found.size}:${found.mtimeMs}`);
    }
  }
}

function describe(file: string): Found | (ScannedLora & Adapter) {
  const base = { path: file, name: path.basename(file, path.extname(file)), copies: [] };
  try {
    const { header, size } = readHeader(file);
    if (isAdapter(header)) return { path: file, size, ...describeAdapter(header), ...detailsOf(file, header.metadata) };
    const { role, family, variant } = classify(header, path.basename(file));
    return { ...base, role, family, variant, size, problem: null };
  } catch (error) {
    return { ...base, role: null, family: null, variant: "standard", size: 0, problem: error instanceof ModelError ? error.message : "This file can't be read." };
  }
}
