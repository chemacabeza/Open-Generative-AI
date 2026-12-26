import { randomUUID } from "node:crypto";
import { renderArtwork } from "../artwork";
import type { Db } from "../db";
import { CheckFailed, type ImageProvider } from "./types";

/** Put this anywhere in a demo prompt to get a failed job on purpose. */
export const DEMO_FAILURE = "[demo:fail]";

interface DemoRow {
  prompt: string;
  aspect_ratio: string;
  created_at: number;
  ready_at: number;
}

/**
 * Behaves like a remote service: it keeps its own records and finishes at a
 * stored time, so reloads and restarts change nothing. Draws locally, with no network.
 */
export function createDemoProvider(db: Db, delayMs: number, now: () => number = Date.now): ImageProvider {
  return {
    async submit(requestId, input) {
      const providerJobId = `demo_${randomUUID()}`;
      db.prepare(
        `INSERT INTO demo_jobs (provider_job_id, request_id, prompt, aspect_ratio, created_at, ready_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(providerJobId, requestId, input.prompt, input.aspectRatio, now(), now() + delayMs);
      return { providerJobId };
    },

    async check(providerJobId) {
      const row = db.prepare("SELECT * FROM demo_jobs WHERE provider_job_id = ?").get(providerJobId) as
        | DemoRow
        | undefined;
      if (!row) throw new CheckFailed("The demo record for this image is missing.", { giveUpAfter: 1 });
      if (now() < row.ready_at) {
        return { state: now() - row.created_at < (row.ready_at - row.created_at) / 4 ? "queued" : "processing" };
      }
      if (row.prompt.includes(DEMO_FAILURE)) {
        return { state: "failed", message: `This demo failed on purpose, because the prompt contains ${DEMO_FAILURE}.` };
      }
      return { state: "completed", load: async () => renderArtwork(row.prompt, row.aspect_ratio) };
    },

    async findByRequestId(requestId) {
      const row = db.prepare("SELECT provider_job_id FROM demo_jobs WHERE request_id = ?").get(requestId) as
        | { provider_job_id: string }
        | undefined;
      return row?.provider_job_id ?? null;
    },
  };
}
