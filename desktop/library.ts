import Database from "better-sqlite3";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { openDb, SCHEMA_VERSION } from "../src/lib/server/db";
import { inspectImage } from "../src/lib/server/image";
import { ImageStorage } from "../src/lib/server/storage";

const DB = "azulejo.db";
const MARKER = ".import-unfinished";

/** A problem worth explaining to the user in these words. */
export class ImportError extends Error {}

export interface ImportResult {
  entries: number;
  images: number;
}

interface ImageRow {
  id: string;
  image_file: string;
  image_mime: string;
  width: number;
  height: number;
}

/**
 * Copies a web version's library into an empty desktop one. Everything is built
 * and checked in a folder next to the target before any of it moves in. A marker
 * covers the move itself, so a crash at any point leaves an empty library or a
 * complete one. The source is only read, and downloaded models stay in place.
 */
export async function importLibrary(chosen: string, target: string): Promise<ImportResult> {
  const source = findLibrary(chosen);
  if (existsSync(target) && realpathSync(target) === source) throw new ImportError("That folder is already this app's library.");
  undoInterruptedImport(target);
  assertEmpty(target);

  const parent = path.dirname(target);
  mkdirSync(target, { recursive: true, mode: 0o700 });
  const staging = mkdtempSync(path.join(parent, stagingPrefix(target))); // created with mode 0700
  try {
    await snapshot(source, path.join(staging, DB));
    const result = copyImages(source, staging);
    openDb(staging).close(); // brings an older library up to date
    moveIn(target, staging);
    return result;
  } catch (error) {
    undoInterruptedImport(target);
    throw error;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

const stagingPrefix = (target: string) => `${path.basename(target)}.import-`;

/**
 * Clears what a crashed import left. Must run before the library is opened. The
 * marker is only ever written to a library that was just seen to be empty.
 */
export function undoInterruptedImport(target: string) {
  const parent = path.dirname(target);
  if (!existsSync(parent)) return;
  if (existsSync(path.join(target, MARKER))) {
    rmSync(path.join(target, "images"), { recursive: true, force: true });
    removeDatabase(target);
    rmSync(path.join(target, MARKER));
  }
  for (const name of readdirSync(parent)) {
    if (name.startsWith(stagingPrefix(target))) rmSync(path.join(parent, name), { recursive: true, force: true });
  }
}

function removeDatabase(target: string) {
  for (const suffix of ["", "-wal", "-shm"]) rmSync(path.join(target, DB + suffix), { force: true });
}

function findLibrary(chosen: string) {
  for (const folder of [chosen, path.join(chosen, "data")]) {
    if (existsSync(path.join(folder, DB))) return realpathSync(folder);
  }
  throw new ImportError("That folder has no Azulejo Studio library. Choose the web project's data folder.");
}

function assertEmpty(target: string) {
  const images = path.join(target, "images");
  const file = path.join(target, DB);
  let used = existsSync(images) && readdirSync(images).length > 0;
  if (existsSync(file)) {
    const db = new Database(file);
    try {
      // Deleted entries count too: their IDs must never be forgotten.
      const table = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'jobs'").get();
      used ||= Boolean(table && db.prepare("SELECT 1 FROM jobs LIMIT 1").get());
    } finally {
      db.close(); // also folds the write-ahead log into the copy
  }
  }
  if (used) throw new ImportError("This app's library isn't empty, so nothing was imported. Importing only works before the first image is made.");
}

async function snapshot(source: string, copy: string) {
  const original = path.join(source, DB);
  if (existsSync(`${original}-shm`)) {
    // The web version may be running: SQLite's backup gives one consistent moment.
    const db = new Database(original, { readonly: true, fileMustExist: true });
    try {
      await db.backup(copy);
    } finally {
      db.close(); // also folds the write-ahead log into the copy
  }
  } else {
    // Nobody has it open. Copying avoids the helper files SQLite would create beside the original.
    copyFileSync(original, copy);
    if (existsSync(`${original}-wal`)) copyFileSync(`${original}-wal`, `${copy}-wal`);
  }
}

function copyImages(source: string, staging: string): ImportResult {
  const db = new Database(path.join(staging, DB));
  try {
    if (db.pragma("integrity_check", { simple: true }) !== "ok") throw new ImportError("The library's database is damaged, so nothing was imported.");
    const version = db.pragma("user_version", { simple: true }) as number;
    if (version < 1 || version > SCHEMA_VERSION) {
      throw new ImportError("The library comes from a different version of Azulejo Studio, so nothing was imported.");
    }
    if (db.prepare("SELECT 1 FROM jobs WHERE status = 'submitting' LIMIT 1").get()) {
      throw new ImportError("The web version is sending a request right now. Try again when it's done.");
    }
    // Pending jobs keep their provider ID, so this app only checks on them.
    db.prepare("UPDATE jobs SET owner_pid = NULL").run();

    const folder = path.join(source, "images");
    const storage = new ImageStorage(staging);
    const rows = db
      .prepare("SELECT id, image_file, image_mime, width, height FROM jobs WHERE image_file IS NOT NULL AND deleted_at IS NULL")
      .all() as ImageRow[];
    for (const row of rows) {
      const bytes = readImage(folder, row);
      const info = inspectImage(bytes);
      if (!info || row.image_file !== `${row.id}.${info.ext}` || info.mime !== row.image_mime || info.width !== row.width || info.height !== row.height) {
        throw new ImportError(`The image file ${path.basename(row.image_file)} doesn't match its history entry, so nothing was imported.`);
      }
      const saved = storage.resolve(storage.save(row.id, info.ext, bytes));
      if (!readFileSync(saved).equals(bytes)) throw new ImportError("An image wasn't copied correctly, so nothing was imported.");
    }
    const { entries } = db.prepare("SELECT count(*) AS entries FROM jobs WHERE deleted_at IS NULL").get() as { entries: number };
    if (readdirSync(path.join(staging, "images")).length !== rows.length) throw new ImportError("Some images weren't copied, so nothing was imported.");
    return { entries, images: rows.length };
  } finally {
    db.close(); // also folds the write-ahead log into the copy
  }
}

function readImage(folder: string, { image_file: name }: ImageRow) {
  const file = path.join(folder, name);
  if (path.basename(name) !== name) throw new ImportError("The library contains an unexpected file path, so nothing was imported.");
  if (!existsSync(file)) throw new ImportError(`The image file ${name} is missing from the library, so nothing was imported.`);
  if (!lstatSync(file).isFile()) throw new ImportError(`${name} isn't a regular file, so nothing was imported.`);
  return readFileSync(file);
}

function moveIn(target: string, staging: string) {
  if (existsSync(path.join(target, "images"))) rmdirSync(path.join(target, "images")); // fails unless empty
  assertEmpty(target);
  writeFileSync(path.join(target, MARKER), "", { flush: true });
  removeDatabase(target);
  renameSync(path.join(staging, "images"), path.join(target, "images"));
  renameSync(path.join(staging, DB), path.join(target, DB));
  rmSync(path.join(target, MARKER));
}
