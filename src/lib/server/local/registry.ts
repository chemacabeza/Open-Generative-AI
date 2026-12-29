import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { AT_ONCE, type Family, type LocalModel, type ModelSource, type Variant } from "../../models";
import { isLoraFolder } from "./drives";
import { FLUX_PARTS, inspectFile, ModelError, type FluxPart } from "./checkpoint";

export type Parts = Record<FluxPart, string>;

export interface Entry {
  id: string;
  name: string;
  path: string;
  family: Family;
  /** Missing in lists from before version 0.4. */
  variant?: Variant;
  size: number;
  modified: number;
  source?: ModelSource;
  /** The other files a FLUX diffusion model needs. */
  parts?: Parts;
}

export interface Destination {
  path: string;
  /** Whether it was on the system's own disk when it was chosen. If that changes, its drive isn't connected. */
  root?: boolean;
}

interface Saved {
  device: string;
  selected: string | null;
  models: Entry[];
  /** Extra folders to scan. */
  folders: string[];
  /** Where LoRAs go, or null for the app's own folder. */
  downloads: string | null;
  /** Where checkpoints go, or null for the suggested folder. */
  checkpoints: Destination | null;
  /** How many downloads run together. */
  atOnce: number;
}

const EMPTY: Saved = { device: "auto", selected: null, models: [], folders: [], downloads: null, checkpoints: null, atOnce: AT_ONCE.usual };

/** Remembers where model files are. It never moves, changes or deletes them. */
export class ModelRegistry {
  private readonly file: string;
  private saved: Saved;

  constructor(
    readonly folder: string,
    /** Where LoRAs are saved until the user chooses another folder. */
    private readonly usual = folder,
  ) {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    this.file = path.join(folder, "models.json");
    this.saved = read(this.file);
  }

  get device() {
    return this.saved.device;
  }

  set device(device: string) {
    this.write({ ...this.saved, device });
  }

  get folders(): readonly string[] {
    return this.saved.folders;
  }

  set folders(folders: readonly string[]) {
    this.write({ ...this.saved, folders: [...new Set(folders)] });
  }

  get downloads() {
    return this.saved.downloads ?? this.usual;
  }

  set downloads(folder: string) {
    this.write({ ...this.saved, downloads: folder === this.usual ? null : folder });
  }

  get checkpoints() {
    return this.saved.checkpoints;
  }

  set checkpoints(checkpoints: Destination | null) {
    this.write({ ...this.saved, checkpoints });
  }

  get atOnce() {
    return this.saved.atOnce;
  }

  set atOnce(count: number) {
    if (!isAtOnce(count)) throw new ModelError(`Choose from ${AT_ONCE.min} to ${AT_ONCE.max} downloads at the same time.`);
    this.write({ ...this.saved, atOnce: count });
  }

  /** The model to start with, or null if it left the list. */
  get selected() {
    return this.saved.models.some(({ id }) => id === this.saved.selected) ? this.saved.selected : null;
  }

  select(id: unknown) {
    if (!this.saved.models.some((entry) => entry.id === id)) throw new ModelError("That model isn't in your list.");
    if (id !== this.saved.selected) this.write({ ...this.saved, selected: id as string });
  }

  /** `hashOf` answers only for files that were read before. */
  list(hashOf: (file: string) => string | null = () => null): LocalModel[] {
    return this.saved.models.map((entry) => ({
      id: entry.id,
      name: entry.name,
      path: entry.path,
      family: entry.family,
      variant: entry.variant ?? "standard",
      size: entry.size,
      sha256: unchanged(entry) ? hashOf(entry.path) : null,
      source: entry.source ?? null,
      available: unchanged(entry),
    }));
  }

  /** The entry for this file, also when it is reached by another path. */
  known(file: string) {
    const same = this.saved.models.find((entry) => entry.path === file);
    if (same) return same;
    const target = identity(file);
    return target === null ? undefined : this.saved.models.find((entry) => identity(entry.path) === target);
  }

  /** Checks the file and adds it. Adding a known file again refreshes its entry. */
  add(chosen: string, { source, parts }: { source?: ModelSource; parts?: Partial<Parts> } = {}): LocalModel {
    if (!path.isAbsolute(chosen) || path.extname(chosen).toLowerCase() !== ".safetensors") {
      throw new ModelError("Choose a file that ends in .safetensors.");
    }
    const { role, family, variant, size } = inspectFile(chosen);
    if (role !== "checkpoint" && role !== "flux") throw new ModelError(`This is ${FLUX_PARTS[role]}. FLUX uses it together with a diffusion model, so add that one instead.`);
    const missing = role === "flux" ? (Object.keys(FLUX_PARTS) as FluxPart[]).filter((part) => !parts?.[part]) : [];
    if (missing.length > 0) {
      throw new ModelError(`This is only FLUX's diffusion model. It also needs ${missing.map((part) => FLUX_PARTS[part]).join(", ")}. Put them in one of the scanned folders, then scan again.`);
    }
    const file = realpathSync(chosen);
    const known = this.known(file);
    const entry: Entry = {
      id: known?.id ?? randomUUID(),
      name: path.basename(chosen, path.extname(chosen)).slice(0, 80),
      path: file,
      family,
      variant,
      size,
      modified: statSync(file).mtimeMs,
      ...((source ?? known?.source) && { source: source ?? known?.source }),
      ...(role === "flux" && { parts: parts as Parts }),
    };
    const models = known ? this.saved.models.map((each) => (each === known ? entry : each)) : [...this.saved.models, entry];
    this.write({ ...this.saved, models });
    return this.list().find(({ id }) => id === entry.id)!;
  }

  /** Records where a file came from, once its content is known to match. */
  attribute(id: string, source: ModelSource) {
    this.write({ ...this.saved, models: this.saved.models.map((entry) => (entry.id === id ? { ...entry, source } : entry)) });
  }

  remove(id: string) {
    this.write({ ...this.saved, models: this.saved.models.filter((entry) => entry.id !== id) });
  }

  /** A model that is ready to run, or an explanation. */
  resolve(id: string): Entry {
    const entry = this.saved.models.find((each) => each.id === id);
    if (!entry) throw new ModelError("That model was removed. Choose another one, or add it again in the Model Library.");
    if (!unchanged(entry)) {
      throw new ModelError(`The model file ${entry.path} is missing or has changed. Put it back, or add it again in the Model Library.`);
    }
    return entry;
  }

  private write(next: Saved) {
    const temp = `${this.file}.tmp`;
    writeFileSync(temp, JSON.stringify(next, null, 2), { mode: 0o600, flush: true });
    renameSync(temp, this.file);
    this.saved = next;
  }
}

const isAtOnce = (count: unknown): count is number => Number.isInteger(count) && (count as number) >= AT_ONCE.min && (count as number) <= AT_ONCE.max;

function read(file: string): Saved {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return EMPTY;
  }
  try {
    const { device, selected, models, folders, downloads, checkpoints, atOnce } = JSON.parse(text) as Partial<Saved>;
    if (typeof device === "string" && Array.isArray(models)) {
      // Earlier versions saved fewer things.
      return {
        device,
        selected: typeof selected === "string" ? selected : null,
        models: models.map((entry) => (entry.variant ? entry : { ...entry, variant: variantOf(entry.path) })),
        folders: Array.isArray(folders) ? folders.filter((each) => typeof each === "string") : [],
        downloads: typeof downloads === "string" ? downloads : null,
        // Before version 0.4.7, one folder was for both.
        checkpoints: checkpoints === undefined ? (typeof downloads === "string" && !isLoraFolder(downloads) ? { path: downloads } : null) : typeof checkpoints?.path === "string" ? checkpoints : null,
        atOnce: isAtOnce(atOnce) ? atOnce : AT_ONCE.usual,
      };
    }
  } catch {}
  // Only a list of paths, so starting again loses little. Keep the old file for inspection.
  renameSync(file, `${file}.damaged`);
  return EMPTY;
}

function variantOf(file: string): Variant {
  try {
    return inspectFile(file).variant;
  } catch {
    return "standard";
  }
}

function identity(file: string) {
  try {
    const { dev, ino } = statSync(file, { bigint: true });
    return `${dev}:${ino}`;
  } catch {
    return null;
  }
}

function unchanged(entry: Entry) {
  try {
    const stat = statSync(entry.path);
    return stat.isFile() && stat.size === entry.size && stat.mtimeMs === entry.modified && Object.values(entry.parts ?? {}).every((part) => statSync(part).isFile());
  } catch {
    return false;
  }
}
