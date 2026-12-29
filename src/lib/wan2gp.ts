import type { CloudTool } from "./cloud/tools";

/** Models of Wan2GP are asked for like cloud models, but run on the user's own computer. */
export const isWan2gp = (tool: string | undefined): boolean => /^(image|video|animate)\/wan2gp:/.test(tool ?? "");

export interface Wan2gpConfig {
  /** Its folder on this computer, which comes first. */
  dir: string;
  /** Another Python than the one in that folder. */
  python: string;
  /** The address of its server, on this computer or another one. */
  url: string;
}

export interface Wan2gpView {
  config: Wan2gpConfig;
  mode: "local" | "remote" | null;
  /** Why nothing can be made now, or null. */
  problem: string | null;
  tools: CloudTool[];
}
