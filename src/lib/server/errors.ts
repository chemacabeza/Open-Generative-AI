/**
 * An error whose message is meant for the user. Next.js can load a class once per
 * route, so `instanceof` isn't reliable across routes; the status is.
 */
export class KnownError extends Error {
  constructor(
    message: string,
    readonly httpStatus: number = 400,
  ) {
    super(message);
  }
}

export const knownStatus = (error: unknown): number | null =>
  error instanceof Error && typeof (error as KnownError).httpStatus === "number" ? (error as KnownError).httpStatus : null;
