import Database from "better-sqlite3";
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { openDb, SCHEMA_VERSION } from "../src/lib/server/db";
import { inspectMedia } from "../src/lib/server/media";
import { uploadsOf } from "../src/lib/server/jobService";
import { ImageStorage } from "../src/lib/server/storage";
import { Uploads } from "../src/lib/server/uploads";

const DB = "azulejo.db";
const MARKER = ".import-unfinished";
/** Results, and the files that were chosen to make them from. */
const FOLDERS = ["images", "uploads"];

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
  width: number | null;
  height: number | null;
  extra_files: string | null;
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
    checkCopy(staging);
    openDb(staging).close(); // brings an older library up to date
    const result = copyImages(source, staging);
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
    for (const folder of FOLDERS) empty(path.join(target, folder));
    removeDatabase(target);
    rmSync(path.join(target, MARKER));
  }
  for (const name of readdirSync(parent)) {
    if (name.startsWith(stagingPrefix(target))) rmSync(path.join(parent, name), { recursive: true, force: true });
  }
}

/** On a Mac the pictures are behind a link, which has to stay. */
const isLink = (folder: string) => lstatSync(folder, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;

function empty(folder: string) {
  if (!isLink(folder)) return rmSync(folder, { recursive: true, force: true });
  if (existsSync(folder)) for (const name of readdirSync(folder)) rmSync(path.join(folder, name), { recursive: true, force: true });
}

function removeDatabase(target: string) {
  for (const suffix of ["", "-wal", "-shm"]) rmSync(path.join(target, DB + suffix), { force: true });
}

function findLibrary(chosen: string) {
  for (const folder of [chosen, path.join(chosen, "data")]) {
    if (existsSync(path.join(folder, DB))) return realpathSync(folder);
  }
  throw new ImportError("That folder has no Open Generative AI library. Choose the web project's data folder.");
}

function assertEmpty(target: string) {
  const file = path.join(target, DB);
  let used = FOLDERS.some((name) => existsSync(path.join(target, name)) && readdirSync(path.join(target, name)).length > 0);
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

function checkCopy(staging: string) {
  const db = new Database(path.join(staging, DB));
  try {
    if (db.pragma("integrity_check", { simple: true }) !== "ok") throw new ImportError("The library's database is damaged, so nothing was imported.");
    const version = db.pragma("user_version", { simple: true }) as number;
    if (version < 1 || version > SCHEMA_VERSION) {
      throw new ImportError("The library comes from a different version of Open Generative AI, so nothing was imported.");
    }
    if (db.prepare("SELECT 1 FROM jobs WHERE status = 'submitting' LIMIT 1").get()) {
      throw new ImportError("The web version is sending a request right now. Try again when it's done.");
    }
  } finally {
    db.close(); // also folds the write-ahead log into the copy
  }
}

function copyImages(source: string, staging: string): ImportResult {
  const db = new Database(path.join(staging, DB));
  try {
    // Pending jobs keep their provider ID, so this app only checks on them.
    db.prepare("UPDATE jobs SET owner_pid = NULL").run();

    const folder = path.join(source, "images");
    const storage = new ImageStorage(staging);
    const rows = db
      .prepare("SELECT id, image_file, image_mime, width, height, extra_files FROM jobs WHERE image_file IS NOT NULL AND deleted_at IS NULL")
      .all() as ImageRow[];
    let files = 0;
    for (const row of rows) {
      const extra = row.extra_files ? (JSON.parse(row.extra_files) as { file: string; mime: string }[]) : [];
      for (const [part, { file, mime }] of [{ file: row.image_file, mime: row.image_mime }, ...extra].entries()) {
        const bytes = readImage(folder, file);
        const info = inspectMedia(bytes);
        const sized = part > 0 || !info || (info.width === row.width && info.height === row.height);
        if (!info || file !== `${row.id}${part ? `-${part}` : ""}.${info.ext}` || info.mime !== mime || !sized) {
          throw new ImportError(`The image file ${path.basename(file)} doesn't match its history entry, so nothing was imported.`);
        }
        const saved = storage.resolve(storage.save(row.id, info.ext, bytes, part));
        if (!readFileSync(saved).equals(bytes)) throw new ImportError("An image wasn't copied correctly, so nothing was imported.");
        files++;
      }
    }
    copyUploads(db, source, staging);
    const { entries } = db.prepare("SELECT count(*) AS entries FROM jobs WHERE deleted_at IS NULL").get() as { entries: number };
    if (readdirSync(path.join(staging, "images")).length !== files) throw new ImportError("Some images weren't copied, so nothing was imported.");
    return { entries, images: files };
  } finally {
    db.close(); // also folds the write-ahead log into the copy
  }
}

/** What entries were made from. A file that is gone only means that entry can't be made again. */
function copyUploads(db: Database.Database, source: string, staging: string) {
  const from = new Uploads(source, false);
  const rows = db.prepare("SELECT * FROM jobs WHERE deleted_at IS NULL AND (cloud IS NOT NULL OR settings IS NOT NULL)").all() as { cloud: string | null; settings: string | null; regenerated: string | null }[];
  mkdirSync(path.join(staging, "uploads"), { recursive: true, mode: 0o700 });
  for (const id of new Set(rows.flatMap(uploadsOf))) {
    const found = from.find(id);
    if (found) copyFileSync(found.path, path.join(staging, "uploads", path.basename(found.path)));
  }
}

function readImage(folder: string, name: string) {
  const file = path.join(folder, name);
  if (path.basename(name) !== name) throw new ImportError("The library contains an unexpected file path, so nothing was imported.");
  if (!existsSync(file)) throw new ImportError(`The image file ${name} is missing from the library, so nothing was imported.`);
  if (!lstatSync(file).isFile()) throw new ImportError(`${name} isn't a regular file, so nothing was imported.`);
  return readFileSync(file);
}

function moveIn(target: string, staging: string) {
  for (const name of FOLDERS) if (existsSync(path.join(target, name)) && !isLink(path.join(target, name))) rmdirSync(path.join(target, name)); // fails unless empty
  assertEmpty(target);
  writeFileSync(path.join(target, MARKER), "", { flush: true });
  removeDatabase(target);
  for (const name of FOLDERS) {
    if (isLink(path.join(target, name))) for (const file of readdirSync(path.join(staging, name))) copyFileSync(path.join(staging, name, file), path.join(target, name, file), constants.COPYFILE_EXCL);
    else renameSync(path.join(staging, name), path.join(target, name));
  }
  renameSync(path.join(staging, DB), path.join(target, DB));
  rmSync(path.join(target, MARKER));
}
