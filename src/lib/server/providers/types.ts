import type { JobInput } from "../../jobs";

/** The provider definitely did not start a job. */
export class SubmitRejected extends Error {}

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
  | { state: "queued" | "processing" }
  | { state: "failed"; message: string }
  | { state: "completed"; load: () => Promise<Buffer>; costCredits?: number };

export interface ImageProvider {
  submit(requestId: string, input: JobInput): Promise<{ providerJobId: string; costCredits?: number }>;
  check(providerJobId: string): Promise<CheckResult>;
  /**
   * Finds a job by our request ID, if the provider supports it. `null` means
   * the provider is certain it never received the request.
   */
  findByRequestId?(requestId: string): Promise<string | null>;
}
