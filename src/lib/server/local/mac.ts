import { execFile } from "node:child_process";
import { totalmem } from "node:os";
import { promisify } from "node:util";
import type { Family, GpuStatus } from "../../models";

/** How pictures are made on a Mac, where the graphics part and all programs share one memory. */
export interface MacProfile {
  id: "8" | "16" | "24";
  label: string;
  /** For the graphics part. */
  metal: string[];
  /** For the processor, which needs no budget of its own. */
  processor: string[];
  /** SDXL's sizes are multiplied by this. */
  scale: number;
  /** Turns SDXL's weights into 8-bit ones while they are read. The file stays as it is. */
  smallWeights: boolean;
  /** A larger model file isn't started at all. */
  largest: number;
}

const GB = 1024 ** 3;
/**
 * Every part of a model is read from disk when its turn comes and leaves the memory afterwards, and the picture
 * is decoded in tiles. The options were checked against the pinned engine (see desktop/engine.json).
 */
const shared = ["--params-backend", "disk", "--attn-type", "flash", "--vae-tiling"];

export function macProfile(bytes = totalmem(), chosen = process.env.AZULEJO_MEMORY_PROFILE): MacProfile {
  const id = chosen === "8" || chosen === "16" ? chosen : bytes < 12 * GB ? "8" : bytes < 20 * GB ? "16" : "24";
  const largest = Math.round(bytes * 0.9);
  if (id === "8") return { id, label: "8 GB: SDXL at 768 pixels with 8-bit weights", metal: ["--max-vram", "4", ...shared], processor: ["--vae-tiling"], scale: 0.75, smallWeights: true, largest };
  if (id === "16") return { id, label: "16 GB: SDXL at full size", metal: ["--max-vram", "9", ...shared, "--vae-tile-size", "512"], processor: ["--vae-tiling"], scale: 1, smallWeights: false, largest };
  return { id, label: "24 GB or more: SDXL at full size", metal: ["--max-vram", String(Math.floor((bytes / GB) * 0.6)), ...shared, "--vae-tile-size", "512"], processor: ["--vae-tiling"], scale: 1, smallWeights: false, largest };
}

/** The profile's options for one model. */
export function macOptions(profile: MacProfile, family: Family, device: string): string[] {
  return [...(device === "CPU" ? profile.processor : profile.metal), ...(profile.smallWeights && family === "sdxl" ? ["--type", "q8_0"] : [])];
}

/** The size that is really painted. The engine wants multiples of 64. */
export function macSize(profile: MacProfile, family: Family, size: readonly [number, number]): readonly [number, number] {
  if (profile.scale === 1 || family === "sd1" || Math.max(...size) <= 768) return size;
  const fit = (side: number) => Math.max(512, Math.round((side * profile.scale) / 64) * 64);
  return [fit(size[0]), fit(size[1])];
}

const run = async (program: string, args: string[]) => (await promisify(execFile)(program, args, { timeout: 3000, maxBuffer: 8 * 1024 * 1024 })).stdout;

/** What programs use now, from vm_stat: everything besides what macOS can hand out at once. */
export function usedMemory(vmStat: string, total: number): number | null {
  const page = Number(/page size of (\d+) bytes/.exec(vmStat)?.[1]);
  const pages = (name: string) => Number(new RegExp(`^${name}:\\s+(\\d+)`, "m").exec(vmStat)?.[1]);
  const free = pages("Pages free") + pages("Pages inactive") + pages("Pages speculative");
  return page && Number.isFinite(free) ? Math.max(0, total - free * page) : null;
}

/** Percent, from ioreg's description of the graphics part. */
export const graphicsBusy = (ioreg: string) => Number(/"Device Utilization %"\s*=\s*(\d+)/.exec(ioreg)?.[1] ?? 0);

export async function readMacGpu(): Promise<GpuStatus | null> {
  try {
    const [name, memory, ioreg] = await Promise.all([run("/usr/sbin/sysctl", ["-n", "machdep.cpu.brand_string"]), run("/usr/bin/vm_stat", []), run("/usr/sbin/ioreg", ["-r", "-d", "1", "-c", "IOAccelerator"]).catch(() => "")]);
    const total = totalmem();
    const used = usedMemory(memory, total);
    return name.trim() && used !== null ? { name: name.trim(), busy: graphicsBusy(ioreg), usedMb: Math.round(used / 1024 ** 2), totalMb: Math.round(total / 1024 ** 2) } : null;
  } catch {
    return null;
  }
}

/** Whether macOS itself says that memory has run out. Being merely full is normal there. */
export async function outOfMemory(): Promise<boolean> {
  return (await run("/usr/sbin/sysctl", ["-n", "kern.memorystatus_vm_pressure_level"]).catch(() => "1")).trim() === "4";
}
