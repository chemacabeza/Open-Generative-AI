import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import path from "node:path";

export type Db = Database.Database;

export const SCHEMA_VERSION = 14;

export function openDb(dataDir: string): Db {
  mkdirSync(dataDir, { recursive: true });
  const db = new Database(path.join(dataDir, "azulejo.db"));
  db.pragma("journal_mode = WAL");
  // A provider job ID must survive a power cut: losing one can mean paying twice.
  db.pragma("synchronous = FULL");
  db.pragma("busy_timeout = 5000");

  db.transaction(() => {
    const version = db.pragma("user_version", { simple: true }) as number;
    if (version > SCHEMA_VERSION) throw new Error("This library was made by a newer version of Open Generative AI");
    if (version < 1) db.exec(`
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
    // Version 2 added local models.
    if (version < 2) db.exec("ALTER TABLE jobs ADD COLUMN settings TEXT; ALTER TABLE jobs ADD COLUMN model_name TEXT; ALTER TABLE jobs ADD COLUMN device TEXT;");
    // Version 3 records which model file made an image.
    if (version < 3) db.exec("ALTER TABLE jobs ADD COLUMN provenance TEXT;");
    // Version 4 added cloud models with files and settings of their own, and results that aren't one image.
    // Only new columns: every earlier entry keeps its values and stays an image.
    if (version < 4) db.exec("ALTER TABLE jobs ADD COLUMN cloud TEXT; ALTER TABLE jobs ADD COLUMN media TEXT NOT NULL DEFAULT 'image'; ALTER TABLE jobs ADD COLUMN extra_files TEXT; CREATE TABLE presets (id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, value TEXT NOT NULL, created_at INTEGER NOT NULL);");
    // Version 5 added the Google Photos library: only new tables. The pictures themselves are files on the shared drive.
    if (version < 5) db.exec(`
      CREATE TABLE IF NOT EXISTS photo_albums (
        id           TEXT PRIMARY KEY,
        url          TEXT NOT NULL UNIQUE,
        name         TEXT,               -- the user's own
        title        TEXT,               -- Google's
        description  TEXT NOT NULL DEFAULT '',
        state        TEXT NOT NULL DEFAULT 'waiting',
        checked_at   INTEGER,
        added_at     INTEGER NOT NULL,
        favorite     INTEGER NOT NULL DEFAULT 0,
        lora         TEXT,
        cover_file   TEXT,               -- from the link
        cover_image  TEXT                -- the user's choice, one of photo_images
      );
      CREATE TABLE IF NOT EXISTS photo_images (
        sha256       TEXT PRIMARY KEY,
        ext          TEXT NOT NULL,
        name         TEXT NOT NULL,
        width        INTEGER NOT NULL,
        height       INTEGER NOT NULL,
        size         INTEGER NOT NULL,
        origin       TEXT NOT NULL,
        added_at     INTEGER NOT NULL,
        favorite     INTEGER NOT NULL DEFAULT 0,
        reference    INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS photo_items (album TEXT NOT NULL, sha256 TEXT NOT NULL, added_at INTEGER NOT NULL, PRIMARY KEY (album, sha256));
      CREATE TABLE IF NOT EXISTS photo_datasets (id TEXT PRIMARY KEY, added_at INTEGER NOT NULL);
    `);
    // Version 6 added Women Studio: whom a picture shows, and what is remembered about each woman.
    if (version < 6) db.exec(`
      ALTER TABLE jobs ADD COLUMN woman TEXT;
      ALTER TABLE jobs ADD COLUMN look TEXT;
      CREATE INDEX jobs_woman ON jobs (woman, created_at DESC) WHERE woman IS NOT NULL AND deleted_at IS NULL;
      CREATE TABLE women (
        id           TEXT PRIMARY KEY,
        name         TEXT,               -- the user's own
        loras        TEXT,               -- SHA-256 of files the user added, as a list
        words        TEXT,               -- trigger words the user entered for those, as a list
        favorite     INTEGER NOT NULL DEFAULT 0,
        hidden       INTEGER NOT NULL DEFAULT 0,
        prefs        TEXT,
        looks        TEXT,
        added_at     INTEGER NOT NULL
      );
    `);
    // Version 7 added the Prompt Gallery: what a vision model saw in each picture, and the user's own prompts.
    if (version < 7) db.exec(`
      ALTER TABLE jobs ADD COLUMN reference TEXT;
      CREATE TABLE image_prompts (
        sha256       TEXT PRIMARY KEY,   -- of the picture, so that the same one is read once
        state        TEXT NOT NULL,      -- done or failed
        analysis     TEXT,
        model        TEXT,
        device       TEXT,
        seconds      REAL,
        tries        INTEGER NOT NULL DEFAULT 0,
        problem      TEXT,
        at           INTEGER NOT NULL
      );
      CREATE TABLE prompt_notes (        -- what the user did with a card
        key          TEXT PRIMARY KEY,
        prompt       TEXT,
        negative     TEXT,
        favorite     INTEGER NOT NULL DEFAULT 0,
        at           INTEGER NOT NULL
      );
      CREATE TABLE prompt_templates (
        id           TEXT PRIMARY KEY,
        name         TEXT NOT NULL,
        value        TEXT NOT NULL,      -- prompt, negative, scene, look, settings, kinds, woman, reference
        created_at   INTEGER NOT NULL,
        updated_at   INTEGER NOT NULL
      );
      CREATE TABLE prompt_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    `);
    // Version 8 added looks from a table. They stay as they came: favorites and changes are in prompt_notes.
    if (version < 8) db.exec(`
      CREATE TABLE prompt_presets (
        key          TEXT PRIMARY KEY,   -- collection/model, so that a second import adds nothing
        model        INTEGER NOT NULL,   -- on Civitai
        profile      TEXT NOT NULL,
        title        TEXT NOT NULL,
        ratio        TEXT NOT NULL,
        prompt       TEXT NOT NULL,
        position     INTEGER NOT NULL,
        added_at     INTEGER NOT NULL
      );
    `);
    // Version 9 added whom each LoRA on this computer shows, so that every one has a picture.
    if (version < 9) db.exec(`
      CREATE TABLE lora_people (
        sha256       TEXT PRIMARY KEY,   -- of the LoRA file
        model        INTEGER,            -- on Civitai. NULL when it shows nobody from there, or it isn't clear
        by           TEXT NOT NULL,      -- sha256, weights, training, likeness, chosen
        compared     TEXT,               -- what it was compared with, so that it is only repeated for new ones
        at           INTEGER NOT NULL
      );
    `);
    // Version 10 added how good each photograph is as a portrait, and which album a dataset was made from.
    if (version < 10) db.exec(`
      CREATE TABLE picture_quality (sha256 TEXT PRIMARY KEY, value TEXT NOT NULL, at INTEGER NOT NULL);
      ALTER TABLE photo_datasets ADD COLUMN album TEXT;
    `);
    // Version 11 added the LoRA Mixer's saved combinations. Only a new table.
    if (version < 11) db.exec(`
      CREATE TABLE combinations (
        id           TEXT PRIMARY KEY,
        name         TEXT NOT NULL,
        mix          TEXT NOT NULL,      -- every choice, with the exact LoRA files and strengths
        about        TEXT NOT NULL,      -- prompt, negative prompt, model and names, as they were
        job          TEXT,               -- the picture that shows it
        favorite     INTEGER NOT NULL DEFAULT 0,
        created_at   INTEGER NOT NULL,
        updated_at   INTEGER NOT NULL
      );
    `);
    // Version 12 added "Create a Woman": what the user wrote down about a character, and her photograph when no LoRA has one.
    // Only a new column and a new table: nobody who is there changes.
    if (version < 12) db.exec(`
      ALTER TABLE women ADD COLUMN profile TEXT;
      CREATE TABLE women_photos (
        woman        TEXT PRIMARY KEY,
        image        BLOB NOT NULL,      -- a small WebP copy, so that she keeps it when the picture is deleted
        job          TEXT,               -- the picture it was made from
        at           INTEGER NOT NULL
      );
    `);
    // Version 13 added "Regenerate Woman": which photograph a new one was made from, what was saved to her gallery, and her earlier profile pictures.
    // Only new columns and a new table: every picture and everybody who is there stays as before.
    if (version < 13) db.exec(`
      ALTER TABLE jobs ADD COLUMN regenerated TEXT;
      ALTER TABLE jobs ADD COLUMN saved_at INTEGER;
      CREATE TABLE women_covers (
        id           INTEGER PRIMARY KEY,
        woman        TEXT NOT NULL,
        image        BLOB,               -- NULL stands for the published picture, which is a file of its own
        mime         TEXT,
        job          TEXT,               -- the picture it was made from, if that is known
        at           INTEGER NOT NULL    -- when another one took its place
      );
      CREATE INDEX women_covers_woman ON women_covers (woman, id DESC);
    `);
    // Version 14 added what was noticed about a job besides its status. Only a new column.
    if (version < 14) db.exec("ALTER TABLE jobs ADD COLUMN outcome TEXT;");
    db.pragma(`user_version = ${SCHEMA_VERSION}`);
  }).immediate();
  return db;
}
