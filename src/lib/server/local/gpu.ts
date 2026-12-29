import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { GpuStatus } from "../../models";
import { readMacGpu } from "./mac";

const FIELDS = "name,utilization.gpu,memory.used,memory.total";

/** What NVIDIA's own tool or macOS reports, or null without either. Other makers have no equivalent that is always installed. */
export async function readGpu(command = "nvidia-smi"): Promise<GpuStatus | null> {
  if (process.platform === "darwin") return readMacGpu();
  try {
    const { stdout } = await promisify(execFile)(command, [`--query-gpu=${FIELDS}`, "--format=csv,noheader,nounits"], { timeout: 3000 });
    const [name, ...rest] = stdout.split("\n")[0].split(",").map((field) => field.trim());
    const [busy, used, total] = rest.map(Number);
    if (!name || ![busy, used, total].every(Number.isFinite)) return null;
    return { name, busy, usedMb: used, totalMb: total };
  } catch {
    return null;
  }
}
