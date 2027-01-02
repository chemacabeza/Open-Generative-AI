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

/** What stopped a local picture, so that it can be named instead of being one error for everything. */
export type Problem = "model" | "lora" | "memory" | "engine";

/** What was noticed about a job besides its status. */
export interface Outcome {
  problem?: Problem;
  /** The picture is there, but it doesn't show the people who were asked for. */
  faces?: FaceCheck & { /** The user looked at it and kept it. */ accepted: boolean };
}

export interface FaceCheck {
  wanted: number;
  found: number;
  /** Who has no place in it. */
  missing: string[];
  /** Why the characters couldn't be painted into it, if only the scene is there. */
  unfinished?: string;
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
  outcome: Outcome | null;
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

const PROBLEM_TITLE: Record<Problem, string> = {
  model: "The model couldn’t be used",
  lora: "A LoRA doesn’t go with this model",
  memory: "There wasn’t enough memory",
  engine: "The engine couldn’t make this image",
};
/** Names what went wrong with a local picture. Null when nothing more is known than that it failed. */
export const problemTitle = ({ status, outcome }: Pick<JobView, "status" | "outcome">) => (status === "failed" && outcome?.problem ? PROBLEM_TITLE[outcome.problem] : null);

const some = (names: readonly string[]) => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
const faceCount = (count: number) => (count === 0 ? "no face" : count === 1 ? "1 face" : `${count} faces`);
/** Why a finished picture should be looked at, or null. */
export function faceWarning({ status, outcome }: Pick<JobView, "status" | "outcome">): string | null {
  if (status !== "completed" || !outcome?.faces) return null;
  const { wanted, found, missing, unfinished } = outcome.faces;
  const who = unfinished ? ` The characters themselves couldn’t be painted into it. ${unfinished}` : missing.length > 0 ? ` ${some(missing)} ${missing.length > 1 ? "aren’t" : "isn’t"} in it.` : found > wanted ? " Somebody is in it whom you didn’t ask for." : "";
  return `This picture shows ${faceCount(found)} instead of ${wanted}.${who}`;
}
/** Whether the user still has to decide about it. */
export const needsReview = (job: Pick<JobView, "status" | "outcome">) => faceWarning(job) !== null && !job.outcome!.faces!.accepted;

export const isPending = (status: JobStatus) =>
  status === "submitting" || status === "queued" || status === "processing";
