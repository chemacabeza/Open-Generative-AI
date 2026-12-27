import { isPending, type JobInput, type JobList, type JobStatus, type JobView } from "../jobs";
import { LOCAL_LIMITS, type Mode } from "../models";
import { randomInt } from "node:crypto";
import type { Db } from "./db";
import { KnownError } from "./errors";
import { inspectImage } from "./image";
import { CheckFailed, SubmitRejected, type ImageProvider } from "./providers/types";
import type { ImageStorage } from "./storage";
import { hashInput, ValidationError } from "./validation";

export class JobConflict extends KnownError {
  constructor(message: string) {
    super(message, 409);
  }
}
export class JobGone extends KnownError {
  constructor(message: string) {
    super(message, 410);
  }
}

interface JobRow {
  id: string;
  input_hash: string;
  mode: Mode;
  model: string;
  prompt: string;
  aspect_ratio: string;
  status: JobStatus;
  submissions: number;
  provider_job_id: string | null;
  message: string | null;
  can_recheck: number;
  check_failures: number;
  next_check_at: number | null;
  tracking_since: number;
  owner_pid: number | null;
  image_file: string | null;
  image_mime: string | null;
  width: number | null;
  height: number | null;
  cost_credits: number | null;
  created_at: number;
  completed_at: number | null;
  deleted_at: number | null;
  settings: string | null;
  model_name: string | null;
  device: string | null;
  provenance: string | null;
}

const LEASE_MS = 120_000; // longer than any single check, including the download
const SUBMIT_LIMIT_MS = 90_000; // longer than any submission timeout
const TRACK_LIMIT_MS = 24 * 60 * 60_000;
const MAX_BACKOFF_MS = 60_000;

const UNCONFIRMED =
  "The connection dropped before the provider confirmed this request. It may still have started, and been charged.";

export interface JobServiceOptions {
  db: Db;
  storage: ImageStorage;
  providers: Partial<Record<Mode, ImageProvider>>;
  now?: () => number;
  pid?: number;
  isAlive?: (pid: number) => boolean;
}

/**
 * Owns every job. The rules that prevent paying twice:
 *  - a row is stored under the browser's request ID before the provider is contacted;
 *  - `submit` runs only for the call that inserted the row, and `submissions` can never exceed 1;
 *  - everything else (polling, reloads, restarts, rechecks) only reads from the provider.
 */
export class JobService {
  private readonly db: Db;
  private readonly storage: ImageStorage;
  private readonly providers: Partial<Record<Mode, ImageProvider>>;
  private readonly now: () => number;
  private readonly pid: number;
  private readonly isAlive: (pid: number) => boolean;
  private readonly submissions = new Set<Promise<void>>();

  constructor(options: JobServiceOptions) {
    this.db = options.db;
    this.storage = options.storage;
    this.providers = options.providers;
    this.now = options.now ?? Date.now;
    this.pid = options.pid ?? process.pid;
    this.isAlive = options.isAlive ?? processIsAlive;
  }

  /**
   * Records the request, then submits it if this call created the row.
   * `submission` settles once the provider has answered; callers need not wait.
   */
  create(id: string, input: JobInput, modelName: string | null = null): { job: JobView; created: boolean; submission: Promise<void> } {
    if (!this.providers[input.mode]) throw new ValidationError(`${input.mode === "local" ? "Local AI" : "MuAPI Cloud"} isn't set up on this computer.`);
    const now = this.now();
    const hash = hashInput(input);
    // Chosen here, so history can show it and the image can be made again.
    const settings = input.settings && { ...input.settings, seed: input.settings.seed ?? randomInt(LOCAL_LIMITS.seed[1]) };
    const inserted = this.db
      .prepare(
        `INSERT INTO jobs (id, input_hash, mode, model, prompt, aspect_ratio, status, tracking_since, owner_pid, created_at, settings, model_name)
         VALUES (?, ?, ?, ?, ?, ?, 'submitting', ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
      )
      .run(id, hash, input.mode, input.model, input.prompt, input.aspectRatio, now, this.pid, now, settings ? JSON.stringify(settings) : null, modelName);

    const row = this.row(id)!;
    if (inserted.changes === 1) {
      const submission = this.submit(row).finally(() => this.submissions.delete(submission));
      this.submissions.add(submission);
      return { job: view(row), created: true, submission };
    }
    if (row.deleted_at) throw new JobGone("That image was deleted. Start a new one instead.");
    if (row.input_hash !== hash) throw new JobConflict("That request ID was already used with different settings.");
    return { job: view(row), created: false, submission: Promise.resolve() };
  }

  /** Resolves when no request is waiting for a provider's first answer. */
  async submissionsSettled(): Promise<void> {
    await Promise.allSettled(this.submissions);
  }

  get(id: string): JobView | null {
    const row = this.row(id);
    if (row?.deleted_at) throw new JobGone("That image was deleted.");
    return row ? view(row) : null;
  }

  list(limit: number): JobList {
    const rows = this.db
      .prepare("SELECT * FROM jobs WHERE deleted_at IS NULL ORDER BY created_at DESC, rowid DESC LIMIT ?")
      .all(limit) as JobRow[];
    const { total } = this.db.prepare("SELECT count(*) AS total FROM jobs WHERE deleted_at IS NULL").get() as {
      total: number;
    };
    return { jobs: rows.map(view), total };
  }

  image(id: string): { path: string; mime: string; name: string } | null {
    const row = this.row(id);
    if (!row?.image_file || !row.image_mime || row.deleted_at) return null;
    return { path: this.storage.resolve(row.image_file), mime: row.image_mime, name: row.image_file };
  }

  /** Checks the provider again for a job we lost track of. Never submits. */
  recheck(id: string): JobView | null {
    this.db
      .prepare(
        `UPDATE jobs SET next_check_at = @now, tracking_since = @now, check_failures = 0,
           status = CASE WHEN provider_job_id IS NULL THEN status ELSE 'processing' END,
           message = CASE WHEN provider_job_id IS NULL THEN message ELSE NULL END,
           can_recheck = CASE WHEN provider_job_id IS NULL THEN can_recheck ELSE 0 END
         WHERE id = @id AND can_recheck = 1 AND deleted_at IS NULL`,
      )
      .run({ id, now: this.now() });
    return this.get(id);
  }

  /** Stops an image being made on this computer. Cloud requests can't be taken back. */
  cancel(id: string): JobView | null {
    const row = this.row(id);
    if (!row) return null;
    const provider = this.providers[row.mode];
    if (!provider?.cancel) throw new JobConflict("This image can't be canceled once it has been sent.");
    const cancelled = this.db
      .prepare(
        `UPDATE jobs SET status = 'cancelled', message = 'You canceled this image.', owner_pid = NULL, next_check_at = NULL
         WHERE id = ? AND status IN ('queued', 'processing')`,
      )
      .run(id);
    if (cancelled.changes === 1 && row.provider_job_id) provider.cancel(row.provider_job_id);
    return this.get(id);
  }

  delete(id: string): boolean {
    const row = this.row(id);
    if (!row || row.deleted_at) return false;
    if (isPending(row.status)) throw new JobConflict("This image is still being made. Delete it once it finishes.");
    this.db
      .prepare("UPDATE jobs SET deleted_at = ?, prompt = '', settings = NULL, provenance = NULL, message = NULL, next_check_at = NULL WHERE id = ?")
      .run(this.now(), id);
    this.db.prepare("DELETE FROM demo_jobs WHERE request_id = ?").run(id);
    if (row.image_file) this.storage.remove(row.image_file);
    return true;
  }

  /** Releases work held by a process that no longer exists. Call once at startup. */
  recover() {
    const now = this.now();
    const held = this.db.prepare("SELECT * FROM jobs WHERE owner_pid IS NOT NULL").all() as JobRow[];
    for (const row of held) {
      if (row.owner_pid !== this.pid && this.isAlive(row.owner_pid!)) continue;
      if (row.status === "submitting") this.submissionInterrupted(row);
      else this.db.prepare("UPDATE jobs SET owner_pid = NULL, next_check_at = ? WHERE id = ?").run(now, row.id);
    }
    const deleted = this.db
      .prepare("SELECT image_file FROM jobs WHERE deleted_at IS NOT NULL AND image_file IS NOT NULL")
      .all() as { image_file: string }[];
    for (const { image_file } of deleted) this.storage.remove(image_file);
    this.storage.removeStaleTemps(now);
  }

  /** Checks every job that is due. Safe to call from several tabs, timers or processes at once. */
  async tick(): Promise<void> {
    const now = this.now();
    const stale = this.db
      .prepare("SELECT * FROM jobs WHERE status = 'submitting' AND created_at < ?")
      .all(now - SUBMIT_LIMIT_MS) as JobRow[];
    for (const row of stale) this.submissionInterrupted(row);

    const due = this.db
      .prepare("SELECT id FROM jobs WHERE next_check_at <= ? AND deleted_at IS NULL ORDER BY next_check_at LIMIT 8")
      .all(now) as { id: string }[];
    await Promise.all(due.map(({ id }) => this.checkOnce(id)));
  }

  private async submit(row: JobRow): Promise<void> {
    // Counted before the call: after a crash, 1 means "may have been sent".
    const claimed = this.db
      .prepare("UPDATE jobs SET submissions = 1 WHERE id = ? AND submissions = 0 AND status = 'submitting'")
      .run(row.id);
    if (claimed.changes !== 1) return;
    try {
      const accepted = await this.provider(row.mode).submit(row.id, toInput(row));
      // No status guard: a provider ID is worth keeping even if we had given up on this request.
      this.db
        .prepare(
          `UPDATE jobs SET provider_job_id = ?, status = 'queued', message = NULL, can_recheck = 0, owner_pid = NULL,
             cost_credits = ?, device = ?, provenance = ?, next_check_at = ? WHERE id = ?`,
        )
        .run(accepted.providerJobId, accepted.costCredits ?? null, accepted.device ?? null, accepted.provenance ? JSON.stringify(accepted.provenance) : null, this.now() + 500, row.id);
    } catch (error) {
      if (error instanceof SubmitRejected) this.fail(row.id, error.message, false);
      else this.markUnconfirmed(row);
    }
  }

  private submissionInterrupted(row: JobRow) {
    if (row.submissions === 0) this.fail(row.id, "The studio stopped before sending this request. Nothing was charged.", false);
    else this.markUnconfirmed(row);
  }

  private markUnconfirmed(row: JobRow) {
    const canLookUp = Boolean(this.providers[row.mode]?.findByRequestId);
    this.db
      .prepare(
        `UPDATE jobs SET status = 'unconfirmed', message = ?, can_recheck = ?, owner_pid = NULL, next_check_at = ?
         WHERE id = ? AND status = 'submitting'`,
      )
      .run(UNCONFIRMED, canLookUp ? 1 : 0, canLookUp ? this.now() : null, row.id);
  }

  private async checkOnce(id: string): Promise<void> {
    // One atomic claim, so concurrent callers never check the same job twice.
    const now = this.now();
    const claimed = this.db
      .prepare(
        "UPDATE jobs SET next_check_at = ?, owner_pid = ? WHERE id = ? AND next_check_at <= ? AND deleted_at IS NULL",
      )
      .run(now + LEASE_MS, this.pid, id, now);
    if (claimed.changes !== 1) return;
    const row = this.row(id)!;
    try {
      if (row.provider_job_id) await this.checkProviderJob(row, row.provider_job_id);
      else await this.lookUp(row);
    } catch (error) {
      this.checkFailed(row, error);
    }
  }

  private async lookUp(row: JobRow) {
    const provider = this.provider(row.mode);
    if (!provider.findByRequestId) return this.schedule(row.id, null);
    const providerJobId = await provider.findByRequestId(row.id);
    if (!providerJobId) {
      return this.fail(row.id, "The provider never received this request. Nothing was charged.", false);
    }
    this.db
      .prepare(
        `UPDATE jobs SET provider_job_id = ?, status = 'queued', message = NULL, can_recheck = 0, owner_pid = NULL,
           next_check_at = ? WHERE id = ? AND deleted_at IS NULL`,
      )
      .run(providerJobId, this.now(), row.id);
  }

  private async checkProviderJob(row: JobRow, providerJobId: string) {
    const result = await this.provider(row.mode).check(providerJobId);
    if (result.state === "failed") return this.fail(row.id, result.message, false);
    if (result.state !== "completed") {
      const age = this.now() - row.tracking_since;
      if (age > TRACK_LIMIT_MS) {
        return this.fail(row.id, "The provider hasn't finished this image after 24 hours, so checking has stopped.", true);
      }
      this.db
        .prepare("UPDATE jobs SET status = ?, message = ?, check_failures = 0 WHERE id = ? AND status <> 'cancelled'")
        .run(result.state, (result.state === "processing" && result.message) || null, row.id);
      return this.schedule(row.id, this.now() + pollDelay(row.mode, age));
    }

    const bytes = await result.load();
    const provenance = await result.identify?.();
    const info = inspectImage(bytes);
    if (!info) throw new CheckFailed("The provider's file isn't a readable image.", { giveUpAfter: 4 });
    // The file name comes from the job ID, so repeating an interrupted save replaces the same file.
    const file = this.storage.save(row.id, info.ext, bytes);
    const kept = this.db
      .prepare(
        `UPDATE jobs SET status = 'completed', message = NULL, can_recheck = 0, owner_pid = NULL, next_check_at = NULL,
           image_file = ?, image_mime = ?, width = ?, height = ?, cost_credits = coalesce(?, cost_credits), provenance = coalesce(?, provenance), completed_at = ?
         WHERE id = ? AND deleted_at IS NULL AND status <> 'cancelled'`,
      )
      .run(file, info.mime, info.width, info.height, result.costCredits ?? null, provenance ? JSON.stringify(provenance) : null, this.now(), row.id);
    if (kept.changes === 0) this.storage.remove(file); // canceled while it was being saved
    this.provider(row.mode).release?.(providerJobId);
  }

  private checkFailed(row: JobRow, error: unknown) {
    const failures = row.check_failures + 1;
    const known = error instanceof CheckFailed;
    if (!known) console.error("[azulejo] check failed for", row.id, error instanceof Error ? error.message : "unknown error");
    const message = known ? error.message : "Checking this image failed.";
    if (known && error.options.giveUpAfter && failures >= error.options.giveUpAfter) {
      return this.fail(row.id, message, true);
    }
    if (this.now() - row.tracking_since > TRACK_LIMIT_MS) return this.fail(row.id, message, true);
    const backoff = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(failures, 6));
    const delay = Math.max(backoff, Math.min(known ? (error.options.retryAfterMs ?? 0) : 0, 5 * MAX_BACKOFF_MS));
    this.db
      .prepare("UPDATE jobs SET check_failures = ?, message = CASE WHEN status = 'unconfirmed' THEN message ELSE ? END WHERE id = ?")
      .run(failures, `${message} Trying again; this doesn't cost anything.`, row.id);
    this.schedule(row.id, this.now() + delay);
  }

  private schedule(id: string, at: number | null) {
    this.db.prepare("UPDATE jobs SET next_check_at = ?, owner_pid = NULL WHERE id = ? AND status <> 'cancelled'").run(at, id);
  }

  private fail(id: string, message: string, canRecheck: boolean) {
    this.db
      .prepare(
        `UPDATE jobs SET status = 'failed', message = ?, can_recheck = ?, owner_pid = NULL, next_check_at = NULL
         WHERE id = ? AND status NOT IN ('completed', 'cancelled')`,
      )
      .run(message, canRecheck ? 1 : 0, id);
  }

  private provider(mode: Mode): ImageProvider {
    const provider = this.providers[mode];
    if (!provider && mode === "local") throw new CheckFailed("Local AI isn't available in this version.", { giveUpAfter: 1 });
    if (!provider) throw new CheckFailed("Add MUAPI_API_KEY and restart the studio to keep checking this image.");
    return provider;
  }

  private row(id: string) {
    return this.db.prepare("SELECT * FROM jobs WHERE id = ?").get(id) as JobRow | undefined;
  }
}

function pollDelay(mode: Mode, age: number) {
  if (mode !== "live") return 500;
  return age < 60_000 ? 2000 : age < 10 * 60_000 ? 5000 : 30_000;
}

const toInput = (row: JobRow): JobInput => ({
  mode: row.mode,
  model: row.model,
  prompt: row.prompt,
  aspectRatio: row.aspect_ratio,
  ...(row.settings && { settings: JSON.parse(row.settings) as JobInput["settings"] }),
});

const view = (row: JobRow): JobView => ({
  ...toInput(row),
  id: row.id,
  modelName: row.model_name,
  device: row.device,
  provenance: row.provenance ? (JSON.parse(row.provenance) as JobView["provenance"]) : null,
  status: row.status,
  message: row.message,
  canRecheck: row.can_recheck === 1,
  providerJobId: row.mode === "live" ? row.provider_job_id : null,
  width: row.width,
  height: row.height,
  costCredits: row.cost_credits,
  createdAt: row.created_at,
  completedAt: row.completed_at,
});

function processIsAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}
