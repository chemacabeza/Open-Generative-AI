/** What the studio knows about Fooocus. scripts/fooocus/manager.py makes it. */
export interface FooocusFile {
  name: string;
  family: string | null;
  bytes: number;
}

export interface FooocusView {
  /** "offline": nothing answers for it here, so it can't be started from the studio. "missing": it isn't installed. */
  state: "offline" | "missing" | "stopped" | "starting" | "running" | "failed";
  problem: string | null;
  version: string | null;
  url: string | null;
  port: number | null;
  startedAt: number | null;
  gpu: { name: string; usedMb: number; totalMb: number; driver: string } | null;
  models: { roots: string[]; missing: string[]; default: string | null; checkpoint: FooocusFile[]; lora: FooocusFile[]; vae: FooocusFile[]; embedding: FooocusFile[]; controlnet: FooocusFile[] } | null;
}

export const FOOOCUS_ACTIONS = ["start", "stop", "restart", "models"] as const;
export type FooocusAction = (typeof FOOOCUS_ACTIONS)[number];
