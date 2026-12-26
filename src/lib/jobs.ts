import type { Mode } from "./models";

export type JobStatus = "submitting" | "unconfirmed" | "queued" | "processing" | "completed" | "failed";

export interface JobInput {
  mode: Mode;
  model: string;
  prompt: string;
  aspectRatio: string;
}

/** What the browser sees. */
export interface JobView extends JobInput {
  id: string;
  status: JobStatus;
  /** Why a job failed, or what a pending job is waiting for. */
  message: string | null;
  /** The provider may still have this image: checking again costs nothing. */
  canRecheck: boolean;
  providerJobId: string | null;
  width: number | null;
  height: number | null;
  costCredits: number | null;
  createdAt: number;
  completedAt: number | null;
}

export interface JobList {
  jobs: JobView[];
  total: number;
}

export const isPending = (status: JobStatus) =>
  status === "submitting" || status === "queued" || status === "processing";
