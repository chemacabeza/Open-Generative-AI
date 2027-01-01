import type { CloudRequest, MediaType } from "./cloud/tools";
import type { LocalSettings, Mode } from "./models";
import type { Regenerated } from "./regenerate";
import type { Look, Reference } from "./women";

export type JobStatus = "submitting" | "unconfirmed" | "queued" | "processing" | "completed" | "failed" | "cancelled";

export interface JobInput {
  mode: Mode;
  model: string;
  prompt: string;
  aspectRatio: string;
  /** Local models only. */
  settings?: LocalSettings;
  /** Models from the cloud catalogue only. */
  cloud?: CloudRequest;
  /** Whom it shows and with which choices, when it was made in Women Studio. */
  woman?: { id: string; look: Look; /** The photograph or preset it was made after. */ reference?: Reference; /** The photograph of her that this one was made from, with Regenerate Woman. */ regenerated?: Regenerated };
}

export interface Provenance {
  file: string;
  /** Null until the file has been read once. */
  sha256: string | null;
  /** Where it was downloaded from, if this app did it. */
  repo: string | null;
  revision: string | null;
  engine: string;
  /** The backend that the engine itself reported, such as Vulkan1. */
  backend: string | null;
  /** Adapters in the order they were applied, with how many weights the engine said it used. */
  loras?: { sha256: string; file: string; tensors: number | null }[];
}

/** What the browser sees. */
export interface JobView extends JobInput {
  id: string;
  /** The model's name when the image was made, for local models. */
  modelName: string | null;
  /** Where a local model ran. */
  device: string | null;
  /** Exactly which file made it, for local models. */
  provenance: Provenance | null;
  status: JobStatus;
  /** Why a job failed, or what a pending job is waiting for. */
  message: string | null;
  /** The provider may still have this image: checking again costs nothing. */
  canRecheck: boolean;
  providerJobId: string | null;
  /** What the result is. */
  media: MediaType;
  /** How many files there are, when a model made more than one. */
  files: number;
  width: number | null;
  height: number | null;
  costCredits: number | null;
  /** Kept in her gallery. */
  saved: boolean;
  createdAt: number;
  completedAt: number | null;
}

export interface JobList {
  jobs: JobView[];
  total: number;
}

/** A picture whose LoRAs can be opened in the LoRA Mixer. */
export const inMixer = ({ mode, settings }: Pick<JobInput, "mode" | "settings">) => mode === "local" && !settings?.edit && (settings?.loras?.length ?? 0) > 0;

export const isPending = (status: JobStatus) =>
  status === "submitting" || status === "queued" || status === "processing";
