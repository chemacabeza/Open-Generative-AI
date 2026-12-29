import { existsSync, realpathSync, statSync } from "node:fs";
import path from "node:path";

/** Where desktops connect drives. Without its drive, a folder here would fill the system's own disk. */
const MOUNTS = /^\/(media|mnt|run\/media|Volumes)\//;

/** The folder itself, or the closest one above it that exists. */
export function nearest(folder: string) {
  while (!existsSync(folder)) folder = path.dirname(folder);
  return folder;
}

export const onRoot = (folder: string) => statSync(nearest(folder)).dev === statSync("/").dev;

/** The path without links, also for a folder that doesn't exist yet. */
export function realFolder(folder: string) {
  const start = nearest(folder);
  return path.join(realpathSync(start), path.relative(start, folder));
}

export const isDisconnected = (folder: string) => [folder, realFolder(folder)].some((each) => MOUNTS.test(each) && onRoot(each));

export const isLoraFolder = (folder: string) => folder.split(path.sep).some((name) => /^loras?$/i.test(name));
