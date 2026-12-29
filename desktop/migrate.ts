import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { closeSync, copyFileSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statfsSync, statSync, writeFileSync, writeSync } from "node:fs";
import path from "node:path";
import { importLibrary, ImportError } from "./library";

/** Written by migration/azulejo-migrate.py on the Ubuntu computer. */
interface Manifest {
  format: 1;
  /** For the storage folder. */
  files: { path: string; size: number; sha256: string }[];
  /** For the library's own folder. */
  settings: { path: string; size: number; sha256: string }[];
  library: { entries: number; size: number; sha256: string } | null;
}

export interface MigrationResult {
  copied: number;
  present: number;
  conflicts: string[];
  /** History entries, or null when the library wasn't imported. */
  entries: number | null;
  note: string | null;
}

/** Stands for the Ubuntu storage folder in the copied database, so that its real path never leaves that computer. */
const TOKEN = "@azulejo-storage@";
const FILES = /^(Models|LoRAs|Google-Photos|Training)\//;
const SETTINGS = ["models/civitai.json", "models/lora-prefs.json", "lora-weights.json"];
const JOBS = "Training/.studio/jobs.json";
const BLOCK = 8 * 1024 * 1024;
const SPARE = 2e9;

function read(from: string): Manifest {
  const file = [from, path.join(from, "Azulejo-Migration")].map((folder) => path.join(folder, "manifest.json")).find((each) => existsSync(each));
  if (!file) throw new ImportError("That folder has no manifest.json. Choose the Azulejo-Migration folder that the migration tool made.");
  let found: Manifest;
  try {
    found = JSON.parse(readFileSync(file, "utf8")) as Manifest;
  } catch {
    throw new ImportError("The migration's list of files is damaged, so nothing was imported.");
  }
  const fine = ({ path: name, size, sha256 }: Manifest["files"][number]) =>
    typeof name === "string" && path.posix.normalize(name) === name && !name.startsWith("/") && !name.split("/").includes("..") && !name.includes("\0") && Number.isSafeInteger(size) && size >= 0 && /^[0-9a-f]{64}$/.test(sha256);
  if (found.format !== 1 || !Array.isArray(found.files) || !Array.isArray(found.settings) || !found.files.every((each) => fine(each) && FILES.test(each.path)) || !found.settings.every((each) => fine(each) && SETTINGS.includes(each.path))) {
    throw new ImportError("This isn't a migration that this version can read, so nothing was imported.");
  }
  return found;
}

function digest(file: string, progress: (bytes: number) => void = () => undefined, copyTo?: string): string {
  const hash = createHash("sha256");
  const block = Buffer.allocUnsafe(BLOCK);
  const from = openSync(file, "r");
  const to = copyTo === undefined ? null : openSync(copyTo, "w", 0o600);
  try {
    for (let size; (size = readSync(from, block, 0, BLOCK, null)) > 0; ) {
      hash.update(block.subarray(0, size));
      if (to !== null) for (let at = 0; at < size; ) at += writeSync(to, block, at, size - at);
      progress(size);
    }
    if (to !== null) fsyncSync(to);
  } finally {
    closeSync(from);
    if (to !== null) closeSync(to);
  }
  return hash.digest("hex");
}

/** Model files by size, so that only files that could be the same are read. */
function bySize(...folders: string[]) {
  const sizes = new Map<number, string[]>();
  for (const folder of folders) {
    if (!existsSync(folder)) continue;
    for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".safetensors")) continue;
      const file = path.join(entry.parentPath, entry.name);
      const { size } = statSync(file);
      sizes.set(size, [...(sizes.get(size) ?? []), file]);
    }
  }
  return sizes;
}

/**
 * Brings over what the user chose on the other computer. Every file is compared with its checksum while it is
 * copied, and nothing that is here already is replaced or stored twice. It can be repeated after an interruption.
 */
export async function migrate(chosen: string, storage: string, data: string, progress: (done: number, total: number, name: string) => void = () => undefined): Promise<MigrationResult> {
  const from = existsSync(path.join(chosen, "manifest.json")) ? chosen : path.join(chosen, "Azulejo-Migration");
  const manifest = read(chosen);
  const result: MigrationResult = { copied: 0, present: 0, conflicts: [], entries: null, note: null };
  const total = manifest.files.reduce((sum, { size }) => sum + size, 0) || 1;
  const missing = manifest.files.filter(({ path: name }) => !existsSync(path.join(storage, name))).reduce((sum, { size }) => sum + size, 0);
  const { bavail, bsize } = statfsSync(storage);
  if (missing + SPARE > bavail * bsize) throw new ImportError(`These files need ${(missing / 1e9).toFixed(1)} GB, and only ${((bavail * bsize) / 1e9).toFixed(1)} GB are free. Nothing was copied.`);

  const known = bySize(path.join(storage, "Models"), path.join(storage, "LoRAs"));
  const hashes = new Map<string, string>();
  const hashOf = (file: string) => hashes.get(file) ?? (hashes.set(file, digest(file)), hashes.get(file)!);
  let done = 0;
  for (const { path: name, size, sha256 } of manifest.files) {
    const source = path.join(from, "files", name);
    const target = path.join(storage, name);
    const start = done;
    const step = (bytes: number) => progress((done += bytes), total, path.basename(name));
    step(0);
    if (existsSync(target)) {
      if (statSync(target).size === size && hashOf(target) === sha256) result.present++;
      else if (name !== JOBS) result.conflicts.push(name); // that list was adapted to this Mac, or is its own
    } else if (name.endsWith(".safetensors") && (known.get(size) ?? []).some((file) => hashOf(file) === sha256)) {
      result.present++; // the same model under another name
    } else {
      if (!existsSync(source) || !lstatSync(source).isFile()) throw new ImportError(`${name} is missing from the migration folder. What was copied before is kept. Run the migration tool again, then repeat this.`);
      mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      const part = `${target}.migrating`;
      if (digest(source, step, part) !== sha256) {
        rmSync(part, { force: true });
        throw new ImportError(`${name} was damaged on the way here, so it wasn't added. Copy the migration folder again, then repeat this.`);
      }
      renameSync(part, target);
      if (name.endsWith(".safetensors")) {
        known.set(size, [...(known.get(size) ?? []), target]);
        hashes.set(target, sha256);
      }
      if (name === JOBS) writeFileSync(target, readFileSync(target, "utf8").replaceAll(TOKEN, JSON.stringify(storage).slice(1, -1)), { mode: 0o600 });
      result.copied++;
    }
    done = start + size;
  }

  if (manifest.library) {
    const library = path.join(from, "library");
    if (digest(path.join(library, "azulejo.db")) !== manifest.library.sha256) throw new ImportError("The copied history is damaged, so it wasn't imported. The files that were copied are kept.");
    if (isEmpty(data)) {
      result.entries = (await importLibrary(library, data)).entries;
      for (const { path: name, sha256 } of manifest.settings) {
        const source = path.join(from, "settings", name);
        const target = path.join(data, name);
        if (existsSync(target) || digest(source) !== sha256) continue;
        mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
        copyFileSync(source, target);
      }
      localize(path.join(data, "azulejo.db"), storage);
    } else result.note = "This Mac has a history of its own, so the other one wasn't imported over it. The files were added.";
  }
  progress(total, total, "");
  return result;
}

function isEmpty(data: string) {
  const file = path.join(data, "azulejo.db");
  if (!existsSync(file)) return true;
  const db = new Database(file);
  try {
    return !db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'jobs'").get() || !db.prepare("SELECT 1 FROM jobs LIMIT 1").get();
  } finally {
    db.close();
  }
}

/** Says where the models are here. */
function localize(file: string, storage: string) {
  const db = new Database(file);
  try {
    const inJson = JSON.stringify(storage).slice(1, -1);
    db.prepare("UPDATE jobs SET provenance = replace(provenance, ?, ?) WHERE provenance LIKE ?").run(TOKEN, inJson, `%${TOKEN}%`);
  } finally {
    db.close();
  }
}

/** One consistent copy of the database and the lists beside it. Pictures are in the storage folder already. */
export async function backUp(data: string, folder: string, now = new Date()): Promise<string> {
  const target = path.join(folder, `azulejo-${now.toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-")}`);
  mkdirSync(path.join(target, "models"), { recursive: true, mode: 0o700 });
  const db = new Database(path.join(data, "azulejo.db"), { readonly: true, fileMustExist: true });
  try {
    await db.backup(path.join(target, "azulejo.db"));
  } finally {
    db.close();
  }
  const copy = new Database(path.join(target, "azulejo.db"));
  const fine = copy.pragma("integrity_check", { simple: true }) === "ok";
  copy.close();
  if (!fine) throw new ImportError("The backup isn't intact. Try again.");
  if (existsSync(path.join(data, "models"))) for (const name of readdirSync(path.join(data, "models"))) if (name.endsWith(".json")) copyFileSync(path.join(data, "models", name), path.join(target, "models", name));
  return target;
}
