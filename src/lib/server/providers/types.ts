import type { FaceCheck, JobInput, Problem, Provenance } from "../../jobs";

/** The provider definitely did not start a job. */
export class SubmitRejected extends Error {
  constructor(
    message: string,
    readonly problem?: Problem,
  ) {
    super(message);
  }
}

/** The provider may or may not have started a job. Never retry automatically. */
export class SubmitUncertain extends Error {}

/** A status check or download failed; the job itself may be fine. */
export class CheckFailed extends Error {
  constructor(
    message: string,
    readonly options: { retryAfterMs?: number; giveUpAfter?: number } = {},
  ) {
    super(message);
  }
}

export type CheckResult =
  /** The message says what it is waiting for, if that is more than its turn. */
  | { state: "queued"; message?: string }
  | { state: "processing"; message?: string }
  | { state: "failed"; message: string; problem?: Problem }
  | { state: "completed"; load: () => Promise<Buffer>; more?: (() => Promise<Buffer>)[]; costCredits?: number; identify?: () => Promise<Provenance>; /** It doesn't show the people who were asked for. */ faces?: FaceCheck };

export interface ImageProvider {
  submit(requestId: string, input: JobInput): Promise<{ providerJobId: string; costCredits?: number; device?: string; provenance?: Provenance }>;
  check(providerJobId: string): Promise<CheckResult>;
  /**
   * Finds a job by our request ID, if the provider supports it. `null` means
   * the provider is certain it never received the request.
   */
  findByRequestId?(requestId: string): Promise<string | null>;
  /** Stops a job. Only for providers that can do so without a charge. */
  cancel?(providerJobId: string): void;
  /** Called once a job's result is stored and the provider can forget it. */
  release?(providerJobId: string): void;
}
