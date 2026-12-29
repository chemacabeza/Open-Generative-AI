import Database from "better-sqlite3";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { importLibrary, undoInterruptedImport } from "../../desktop/library";
import { parseSettings, prepareProfile, resolveProfile, writeSetting } from "../../desktop/profile";
import { openDb, SCHEMA_VERSION } from "../../src/lib/server/db";
import { JobService } from "../../src/lib/server/jobService";
import { hasLaunchSecret, LAUNCH_HEADER } from "../../src/lib/server/localOnly";
import { ImageStorage } from "../../src/lib/server/storage";
import { makeLibrary } from "../support/fixtureLibrary";

let root: string;
beforeEach(() => (root = mkdtempSync(path.join(tmpdir(), "azulejo desktop "))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("launch secret", () => {
  it("is required only when the desktop app sets one", () => {
    expect(hasLaunchSecret(new Headers(), undefined)).toBe(true);
    expect(hasLaunchSecret(new Headers(), "s3cret")).toBe(false);
    expect(hasLaunchSecret(new Headers({ [LAUNCH_HEADER]: "wrong" }), "s3cret")).toBe(false);
    expect(hasLaunchSecret(new Headers({ [LAUNCH_HEADER]: "s3cret" }), "s3cret")).toBe(true);
  });
});

describe("profile", () => {
  it("follows the XDG folders, ignoring relative ones", () => {
    const profile = resolveProfile({ NODE_ENV: "test", XDG_DATA_HOME: "/data here", XDG_CONFIG_HOME: "relative" }, "/home/me");
    expect(profile).toMatchObject({
      data: "/data here/open-generative-ai",
      config: "/home/me/.config/open-generative-ai",
      state: "/home/me/.local/state/open-generative-ai",
      cache: "/home/me/.cache/open-generative-ai",
    });
  });

  it("creates private folders, and never replaces or exposes the settings file", () => {
    const profile = resolveProfile({ NODE_ENV: "test" }, root);
    prepareProfile(profile);
    expect(parseSettings(readFileSync(profile.settingsFile, "utf8"))).toEqual({ MUAPI_API_KEY: "", HF_TOKEN: "", CIVITAI_API_KEY: "" });
    writeFileSync(profile.settingsFile, "MUAPI_API_KEY=mine\n", { mode: 0o644 });
    prepareProfile(profile);
    // From an older version: the new names are added below, once.
    const text = readFileSync(profile.settingsFile, "utf8");
    expect(text.startsWith("MUAPI_API_KEY=mine\n")).toBe(true);
    expect(parseSettings(text)).toEqual({ MUAPI_API_KEY: "mine", HF_TOKEN: "", CIVITAI_API_KEY: "" });
    prepareProfile(profile);
    expect(readFileSync(profile.settingsFile, "utf8")).toBe(text);
    // Without a last line break, a name mustn't end up inside a value.
    writeFileSync(profile.settingsFile, "MUAPI_API_KEY=mine\n# HF_TOKEN=off\nexport CIVITAI_API_KEY=key");
    prepareProfile(profile);
    expect(readFileSync(profile.settingsFile, "utf8")).toBe("MUAPI_API_KEY=mine\n# HF_TOKEN=off\nexport CIVITAI_API_KEY=key");
    writeFileSync(profile.settingsFile, "CIVITAI_API_KEY=key");
    prepareProfile(profile);
    expect(parseSettings(readFileSync(profile.settingsFile, "utf8"))).toEqual({ MUAPI_API_KEY: "", HF_TOKEN: "", CIVITAI_API_KEY: "key" });
    for (const file of [profile.data, profile.config, profile.settingsFile]) expect(statSync(file).mode & 0o077).toBe(0);
  });

  it("changes one setting and nothing else, privately", () => {
    const profile = resolveProfile({ NODE_ENV: "test" }, root);
    prepareProfile(profile);
    const before = "# mine\nMUAPI_API_KEY=a\n# CIVITAI_API_KEY=note\nexport CIVITAI_API_KEY = old\nHF_TOKEN=b";
    writeFileSync(profile.settingsFile, before);
    writeSetting(profile, "CIVITAI_API_KEY", "$&new");
    expect(readFileSync(profile.settingsFile, "utf8")).toBe(before.replace("= old", () => "=$&new"));
    writeSetting(profile, "CIVITAI_API_KEY", "");
    expect(parseSettings(readFileSync(profile.settingsFile, "utf8"))).toEqual({ MUAPI_API_KEY: "a", CIVITAI_API_KEY: "", HF_TOKEN: "b" });
    writeFileSync(profile.settingsFile, "HF_TOKEN=b");
    writeSetting(profile, "CIVITAI_API_KEY", "key");
    expect(readFileSync(profile.settingsFile, "utf8")).toBe("HF_TOKEN=b\nCIVITAI_API_KEY=key\n");
    expect(statSync(profile.settingsFile).mode & 0o777).toBe(0o600);
  });

  it("reads only the settings it knows", () => {
    expect(parseSettings(`# note\nexport MUAPI_API_KEY = "a=b" \r\nNODE_OPTIONS=--inspect\nMUAPI_BASE_URL='http://x'`)).toEqual({
      MUAPI_API_KEY: "a=b",
      MUAPI_BASE_URL: "http://x",
    });
  });
});

describe("quitting", () => {
  it("waits for a submission in progress, so its provider ID is kept", async () => {
    const db = openDb(root);
    let accept!: (value: { providerJobId: string }) => void;
    const jobs = new JobService({
      db,
      storage: new ImageStorage(root),
      providers: { demo: { submit: () => new Promise((resolve) => (accept = resolve)), check: async () => ({ state: "queued" }) } },
    });
    const id = "11111111-1111-4111-8111-111111111111";
    jobs.create(id, { mode: "demo", model: "demo-print", prompt: "x", aspectRatio: "1:1" });
    let settled = false;
    const waiting = jobs.submissionsSettled().then(() => (settled = true));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(settled).toBe(false);
    accept({ providerJobId: "p1" });
    await waiting;
    expect(db.prepare("SELECT provider_job_id AS p FROM jobs").get()).toEqual({ p: "p1" });
    db.close();
  });
});

describe("importing a library", () => {
  const source = () => path.join(root, "web project", "data");
  const target = () => path.join(root, "share", "open-generative-ai");
  const leftovers = () => (existsSync(path.dirname(target())) ? readdirSync(path.dirname(target())).filter((name) => name.includes(".import-")) : []);
  const rows = (dir: string) => {
    const db = new Database(path.join(dir, "azulejo.db"), { readonly: true });
    const all = db.prepare("SELECT id, prompt, submissions, image_file FROM jobs ORDER BY created_at").all();
    db.close();
    return all;
  };

  it("copies a library that is in use, from the project or data folder", async () => {
    const { db } = makeLibrary(source(), 3);
    openDb(target()).close(); // the app has been opened before
    mkdirSync(path.join(target(), "images"));
    expect(await importLibrary(path.dirname(source()), target())).toEqual({ entries: 3, images: 3 });
    expect(rows(target())).toEqual(rows(source()));
    expect(leftovers()).toEqual([]);
    db.close();
  });

  it("adds nothing beside a library that is closed", async () => {
    makeLibrary(source(), 1).db.close();
    const before = readdirSync(source());
    await importLibrary(source(), target());
    expect(readdirSync(source())).toEqual(before);
  });

  it("copies a library left by a crash, including its write-ahead log", async () => {
    const { db } = makeLibrary(path.join(root, "running"), 2);
    mkdirSync(path.join(source(), "images"), { recursive: true });
    for (const name of ["azulejo.db", "azulejo.db-wal", "azulejo.db-shm"]) writeFileSync(path.join(source(), name), readFileSync(path.join(root, "running", name)));
    for (const name of readdirSync(path.join(root, "running/images"))) writeFileSync(path.join(source(), "images", name), readFileSync(path.join(root, "running/images", name)));
    db.close();
    expect(await importLibrary(source(), target())).toEqual({ entries: 2, images: 2 });
  });

  it("keeps a pending job's provider ID, for status checks only", async () => {
    const { db, ids } = makeLibrary(source(), 1);
    db.prepare("UPDATE jobs SET status = 'queued', provider_job_id = 'p1', image_file = NULL WHERE id = ?").run(ids[0]);
    await importLibrary(source(), target());
    db.close();
    const copy = new Database(path.join(target(), "azulejo.db"));
    expect(copy.prepare("SELECT status, provider_job_id, submissions, owner_pid FROM jobs").get()).toEqual({ status: "queued", provider_job_id: "p1", submissions: 1, owner_pid: null });
    copy.close();
  });

  const problems: [string, RegExp, (ids: string[]) => void][] = [
    ["a missing image", /missing/, (ids) => rmSync(path.join(source(), "images", `${ids[1]}.png`))],
    ["a damaged image", /doesn't match/, (ids) => writeFileSync(path.join(source(), "images", `${ids[1]}.png`), "nope")],
    ["a link to another file", /regular file/, (ids) => {
      const file = path.join(source(), "images", `${ids[1]}.png`);
      rmSync(file);
      symlinkSync("/etc/hostname", file);
    }],
    ["a path outside the library", /unexpected file path/, (ids) => {
      const db = new Database(path.join(source(), "azulejo.db"));
      db.prepare("UPDATE jobs SET image_file = '../../secret.png' WHERE id = ?").run(ids[1]);
      db.close();
    }],
    ["a request being sent", /sending a request/, (ids) => {
      const db = new Database(path.join(source(), "azulejo.db"));
      db.prepare("UPDATE jobs SET status = 'submitting' WHERE id = ?").run(ids[1]);
      db.close();
    }],
    ["another version's database", /different version/, () => {
      const db = new Database(path.join(source(), "azulejo.db"));
      db.pragma(`user_version = ${SCHEMA_VERSION + 1}`);
      db.close();
    }],
  ];
  it.each(problems)("stops at %s and leaves nothing behind", async (_name, message, damage) => {
    const { db, ids } = makeLibrary(source(), 3);
    db.close();
    damage(ids);
    openDb(target()).close();
    await expect(importLibrary(source(), target())).rejects.toThrow(message);
    expect(rows(target())).toEqual([]);
    expect(leftovers()).toEqual([]);
    expect(rows(source())).toHaveLength(3);
  });

  it("never touches a library that has anything in it, even a deleted entry", async () => {
    makeLibrary(source(), 1).db.close();
    const { db } = makeLibrary(target(), 1);
    db.prepare("UPDATE jobs SET deleted_at = 1").run();
    db.close();
    const before = rows(target());
    await expect(importLibrary(source(), target())).rejects.toThrow(/isn't empty/);
    expect(rows(target())).toEqual(before);
  });

  it("undoes a move that a crash cut short, and keeps downloaded models", async () => {
    makeLibrary(source(), 2).db.close();
    mkdirSync(path.join(target(), "models"), { recursive: true });
    writeFileSync(path.join(target(), "models/big.safetensors"), "model");
    // As left by a crash after the images moved in, but before the database did.
    mkdirSync(path.join(target(), "images"));
    writeFileSync(path.join(target(), "images/copied.png"), "x");
    writeFileSync(path.join(target(), ".import-unfinished"), "");
    mkdirSync(`${target()}.import-abc`);
    undoInterruptedImport(target());
    expect(readdirSync(target())).toEqual(["models"]);
    expect(leftovers()).toEqual([]);
    expect(await importLibrary(source(), target())).toEqual({ entries: 2, images: 2 });
    expect(readFileSync(path.join(target(), "models/big.safetensors"), "utf8")).toBe("model");
    undoInterruptedImport(target()); // does nothing to a finished one
    expect(rows(target())).toHaveLength(2);
  });

  it("rejects a folder without a library", async () => {
    await expect(importLibrary(root, target())).rejects.toThrow(/no Open Generative AI library/);
  });
});
