import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readlinkSync, rmdirSync, rmSync, statSync, symlinkSync } from "node:fs";
import path from "node:path";

/** What a Mac keeps in the folder that Finder shows. Settings and the database stay in Application Support. */
export const STORAGE_FOLDERS = ["Models", "LoRAs", "LoRAs/Previews", "Images", "Training", "Google-Photos", "Downloads", "Backups"] as const;
/** Pictures that move along to another storage folder. Models are large, so those stay until the user moves them. */
const MOVING = ["Images", "Google-Photos", "LoRAs/Previews"];

export class StorageError extends Error {}

/** The name of a folder on a drive that isn't connected, or null. */
export function missingDrive(storage: string): string | null {
  const drive = /^\/Volumes\/[^/]+/.exec(storage)?.[0];
  return drive && !existsSync(drive) ? drive : null;
}

/** Creates the folders and lets the library keep its pictures there. */
export function prepareStorage(storage: string, data: string) {
  const drive = missingDrive(storage);
  if (drive) throw new StorageError(`The drive ${drive} isn't connected.`);
  mkdirSync(storage, { recursive: true, mode: 0o700 });
  for (const name of STORAGE_FOLDERS) mkdirSync(path.join(storage, name), { recursive: true, mode: 0o700 });
  mkdirSync(data, { recursive: true, mode: 0o700 });
  link(path.join(data, "images"), path.join(storage, "Images"));
}

/** Points the library's picture folder at `target`. Pictures that are still inside the library move there first. */
function link(place: string, target: string) {
  const now = lstatSync(place, { throwIfNoEntry: false });
  if (now?.isSymbolicLink()) {
    if (path.resolve(path.dirname(place), readlinkSync(place)) === path.resolve(target)) return;
    rmSync(place); // only the link
  } else if (now?.isDirectory()) {
    copyNew(place, target);
    for (const name of readdirSync(place)) rmSync(path.join(place, name), { recursive: true });
    rmdirSync(place);
  }
  symlinkSync(target, place, "dir");
}

/** Copies what isn't there yet, and checks that everything arrived. Nothing is ever replaced. */
export function copyNew(from: string, to: string) {
  mkdirSync(to, { recursive: true, mode: 0o700 });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    if (entry.isDirectory()) copyNew(source, target);
    else if (entry.isFile()) {
      if (!existsSync(target)) copyFileSync(source, target, constants.COPYFILE_EXCL);
      if (statSync(target).size !== statSync(source).size) throw new StorageError(`${target} is a different file. Nothing was replaced.`);
    }
  }
}

/** Gets another storage folder ready and copies the pictures. The old folder stays complete. */
export function moveStorage(from: string, to: string, data: string) {
  if (path.resolve(from) === path.resolve(to)) return;
  if (`${path.resolve(to)}${path.sep}`.startsWith(`${path.resolve(from)}${path.sep}`)) throw new StorageError("Choose a folder outside the present one.");
  const drive = missingDrive(to);
  if (drive) throw new StorageError(`The drive ${drive} isn't connected.`);
  for (const name of STORAGE_FOLDERS) mkdirSync(path.join(to, name), { recursive: true, mode: 0o700 });
  if (!missingDrive(from)) for (const name of MOVING) if (existsSync(path.join(from, name))) copyNew(path.join(from, name), path.join(to, name));
  prepareStorage(to, data);
}
