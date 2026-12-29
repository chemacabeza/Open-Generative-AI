/** What the page and the server both know about LoRA training. */

export interface TrainingConfig {
  resolution: number;
  rank: number;
  alpha: number;
  batch: number;
  learningRate: number;
  seed: number;
  /** Total steps, or null to follow the number of pictures. */
  steps: number | null;
}

export const DEFAULT_CONFIG: TrainingConfig = { resolution: 1024, rank: 16, alpha: 16, batch: 1, learningRate: 0.0001, seed: 42, steps: null };
export const CONFIG_LIMITS = { rank: [4, 128], alpha: [1, 128], batch: [1, 4], learningRate: [0.000001, 0.001], seed: [0, 4294967295], steps: [100, 6000] } as const;
export const RESOLUTIONS = [768, 1024] as const;

/** About 120 looks at every picture, within limits that keep small sets from being learned by heart. */
export function planSteps(pictures: number, config: TrainingConfig): { steps: number; epochs: number; repeats: number } {
  const wanted = config.steps ?? Math.min(2400, Math.max(1000, pictures * 120));
  const epochs = 10;
  const repeats = Math.max(1, Math.round((wanted * config.batch) / (pictures * epochs)));
  return { epochs, repeats, steps: Math.ceil((pictures * repeats) / config.batch) * epochs };
}

export interface FoundModel {
  id: number;
  name: string;
  /** The folder it gets. */
  dataset: string;
  url: string;
  description: string;
  versions: { id: number; name: string; baseModel: string; words: string[]; images: number }[];
  images: number;
  subject: string;
  /** Why it can't be imported, or null. */
  blocked: string | null;
  imported: boolean;
}

export interface TrainingImage {
  file: string;
  width: number;
  height: number;
  score: number;
  use: boolean;
  problems: string[];
  notes: string[];
  framing: string | null;
  faces: number;
  processed: string | null;
  caption: string | null;
}

export interface DatasetSummary {
  found: number;
  usable: number;
  quality: number;
  framing: Record<string, number>;
  likeness: number | null;
  warnings: string[];
  buckets: [number, number][];
}

export interface Dataset {
  id: string;
  name: string;
  trigger: string;
  subject: string;
  source: { kind: "civitai"; creator: string; modelId: number; versionIds: number[]; url: string; words: string[]; /** Only pictures that were chosen by hand. */ selection?: boolean } | { kind: "local" };
  folder: string;
  images: number;
  /** Null until it has been prepared. */
  summary: DatasetSummary | null;
  /** How many of the used pictures have a caption. */
  captions: number;
  approved: boolean;
  config: TrainingConfig;
  plan: { steps: number; epochs: number; repeats: number; minutes: number; megabytes: number } | null;
}

export type TrainingStatus = "waiting" | "starting" | "training" | "pausing" | "paused" | "resuming" | "stopping" | "testing" | "done" | "failed" | "canceled" | "interrupted";
export const isTrainingActive = (status: TrainingStatus) => !["done", "failed", "canceled", "interrupted"].includes(status);

export interface Comparison {
  prompt: string;
  strength: number;
  job: string;
  status: string;
  likeness?: number | null;
  faces?: number;
  changed?: number | null;
}

export interface TrainingJob {
  id: string;
  dataset: string;
  name: string;
  status: TrainingStatus;
  message: string | null;
  config: TrainingConfig;
  steps: number;
  epochs: number;
  step: number;
  epoch: number;
  loss: number | null;
  secondsLeft: number | null;
  secondsPerStep: number | null;
  peakMb: number | null;
  device: string | null;
  /** Pictures made while training, as paths for the file route. */
  samples: string[];
  resumable: boolean;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  /** The installed file. */
  output: { path: string; file: string; sha256: string; size: number } | null;
  comparison: Comparison[];
  verdict: { good: boolean; text: string } | null;
}

export interface TrainerGpu {
  name: string;
  busy: number;
  usedMb: number;
  totalMb: number;
  temperature: number;
}

export interface TrainingState {
  folder: string;
  free: number;
  /** Why nothing can be stored there, or null. */
  problem: string | null;
  engine: { state: "missing" | "installing" | "ready" | /** Installed, but its service isn't running. */ "off"; message: string | null };
  base: { path: string; ready: boolean };
  gpu: TrainerGpu | null;
  /** On a Mac, where only the face finder can be installed. */
  mac: boolean;
  creator: string;
  found: FoundModel[];
  datasets: Dataset[];
  jobs: TrainingJob[];
  /** What is going on besides training. */
  task: { label: string; done: number; total: number } | null;
  waitingTasks: number;
  problems: string[];
}
