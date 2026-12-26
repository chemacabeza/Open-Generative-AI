import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import path from "node:path";

export type Db = Database.Database;

const SCHEMA_VERSION = 1;

export function openDb(dataDir: string): Db {
  mkdirSync(dataDir, { recursive: true });
  const db = new Database(path.join(dataDir, "azulejo.db"));
  db.pragma("journal_mode = WAL");
  // A provider job ID must survive a power cut: losing one can mean paying twice.
  db.pragma("synchronous = FULL");
  db.pragma("busy_timeout = 5000");

  db.transaction(() => {
    if ((db.pragma("user_version", { simple: true }) as number) >= SCHEMA_VERSION) return;
    db.exec(`
      CREATE TABLE jobs (
        id              TEXT PRIMARY KEY,   -- the browser's request ID
        input_hash      TEXT NOT NULL,
        mode            TEXT NOT NULL,
        model           TEXT NOT NULL,
        prompt          TEXT NOT NULL,
        aspect_ratio    TEXT NOT NULL,
        status          TEXT NOT NULL,
        submissions     INTEGER NOT NULL DEFAULT 0 CHECK (submissions <= 1),
        provider_job_id TEXT,
        message         TEXT,
        can_recheck     INTEGER NOT NULL DEFAULT 0,
        check_failures  INTEGER NOT NULL DEFAULT 0,
        next_check_at   INTEGER,
        tracking_since  INTEGER NOT NULL,
        owner_pid       INTEGER,            -- process submitting or checking this job
        image_file      TEXT,
        image_mime      TEXT,
        width           INTEGER,
        height          INTEGER,
        cost_credits    REAL,
        created_at      INTEGER NOT NULL,
        completed_at    INTEGER,
        deleted_at      INTEGER             -- kept as a tombstone so an ID is never reused
      );
      CREATE UNIQUE INDEX jobs_provider ON jobs (mode, provider_job_id) WHERE provider_job_id IS NOT NULL;
      CREATE INDEX jobs_history ON jobs (created_at DESC) WHERE deleted_at IS NULL;

      -- The demo provider's own records, standing in for a remote service.
      CREATE TABLE demo_jobs (
        provider_job_id TEXT PRIMARY KEY,
        request_id      TEXT NOT NULL UNIQUE,
        prompt          TEXT NOT NULL,
        aspect_ratio    TEXT NOT NULL,
        created_at      INTEGER NOT NULL,
        ready_at        INTEGER NOT NULL
      );
    `);
    db.pragma(`user_version = ${SCHEMA_VERSION}`);
  }).immediate();
  return db;
}
