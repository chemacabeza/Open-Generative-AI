import type { ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";

/** The computer's own memory, in bytes. */
export interface Ram {
  available: number;
  total: number;
}

const LOOK_MS = 250;
const read = (file: string) => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
};
const kilobytes = (text: string, name: string) => { const found = new RegExp(`^${name}:\\s+(\\d+) kB`, "m").exec(text); return found ? Number(found[1]) * 1024 : null; };

/** What programs can still get before the computer runs out, also within a container's limit. Null where Linux doesn't tell. */
export function readRam(root = ""): Ram | null {
  const info = read(`${root}/proc/meminfo`);
  const available = kilobytes(info, "MemAvailable");
  const total = kilobytes(info, "MemTotal");
  if (available === null || total === null) return null;
  const limit = Number.parseInt(read(`${root}/sys/fs/cgroup/memory.max`), 10); // "max" without a limit
  const used = Number.parseInt(read(`${root}/sys/fs/cgroup/memory.current`), 10);
  if (!(limit < total) || Number.isNaN(used)) return { available, total };
  const cache = Number(/^inactive_file (\d+)/m.exec(read(`${root}/sys/fs/cgroup/memory.stat`))?.[1] ?? 0);
  return { available: Math.min(available, Math.max(0, limit - used + cache)), total: limit };
}

/** The memory of a process. What a graphics driver holds for it is counted as a file and as shared memory, so only once here. */
export function sizeOf(pid: number, root = ""): number {
  const status = read(`${root}/proc/${pid}/status`);
  const [own, file, shared] = ["RssAnon", "RssFile", "RssShmem"].map((name) => kilobytes(status, name) ?? 0);
  return own + Math.max(file, shared);
}

/** No engine starts with less than this. */
export const toStart = ({ total }: Ram) => Math.min(6e9, total / 4);
/** With less than this, the engine is stopped, so that the computer doesn't freeze. */
export const toStop = ({ total }: Ram) => Math.min(3e9, total / 8);

/** Stops a program before it uses up the computer's memory. `most` is what it may use itself. */
export function watchRam(child: ChildProcess, ram: () => Ram | null, most = Infinity, size: (pid: number) => number = sizeOf) {
  const timer = setInterval(() => {
    const now = ram();
    const own = most < Infinity && child.pid !== undefined ? size(child.pid) : 0;
    if (own <= most && (!now || now.available >= toStop(now))) return;
    clearInterval(timer);
    console.error(`[azulejo] the engine was stopped to protect the computer: ${own ? `it used ${(own / 1e9).toFixed(1)} GB, and ` : ""}${now ? (now.available / 1e9).toFixed(1) : "?"} GB of memory were free`);
    child.kill("SIGKILL");
  }, LOOK_MS);
  timer.unref();
  const end = () => clearInterval(timer);
  child.once("exit", end);
  child.once("error", end);
}
