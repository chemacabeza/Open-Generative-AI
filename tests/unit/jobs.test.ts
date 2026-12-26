import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JobInput } from "@/lib/jobs";
import { openDb, type Db } from "@/lib/server/db";
import { JobConflict, JobGone, JobService } from "@/lib/server/jobService";
import { createDemoProvider, DEMO_FAILURE } from "@/lib/server/providers/demo";
import { createMuapiProvider } from "@/lib/server/providers/muapi";
import { ImageStorage } from "@/lib/server/storage";
import { FAKE_PNG, startFakeMuapi, TEST_KEY, type FakeMuapi } from "../support/fakeMuapi";

const LIVE: JobInput = { mode: "live", model: "nano-banana", prompt: "a tile", aspectRatio: "4:3" };
const DEMO: JobInput = { mode: "demo", model: "demo-print", prompt: "a tile", aspectRatio: "1:1" };

let dir: string;
let db: Db;
let api: FakeMuapi;
let clock: number;

beforeEach(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "azulejo-"));
  db = openDb(dir);
  api = await startFakeMuapi();
  clock = 1_800_000_000_000;
});
afterEach(async () => {
  db.close();
  await api.close();
  rmSync(dir, { recursive: true, force: true });
});

const service = (options: Partial<ConstructorParameters<typeof JobService>[0]> = {}) =>
  new JobService({
    db,
    storage: new ImageStorage(dir),
    providers: {
      demo: createDemoProvider(db, 5000, () => clock),
      live: createMuapiProvider(TEST_KEY, api.url),
    },
    now: () => clock,
    ...options,
  });

/** Moves time forward until the job settles, as the server's timer would. */
async function follow(jobs: JobService, id: string, steps = 60) {
  for (let i = 0; i < steps; i++) {
    const job = jobs.get(id)!;
    if (job.status === "completed" || job.status === "failed") return job;
    clock += 1000;
    await jobs.tick();
  }
  return jobs.get(id)!;
}

async function submitted(jobs: JobService, input: JobInput, id = randomUUID()) {
  await jobs.create(id, input).submission;
  return id;
}

describe("submitting", () => {
  it("sends the documented request and saves the image before completing", async () => {
    api.plan.check = ["queued", "processing", "completed"];
    const jobs = service();
    const id = await submitted(jobs, LIVE);
    expect(jobs.get(id)).toMatchObject({ status: "queued", providerJobId: "req-1" });
    expect(api.seen.submissions).toEqual([
      { path: "/api/v1/nano-banana", body: { prompt: "a tile", aspect_ratio: "4:3" }, key: TEST_KEY },
    ]);

    expect(await follow(jobs, id)).toMatchObject({ status: "completed", width: 8, height: 6, costCredits: 3 });
    expect(readFileSync(jobs.image(id)!.path).equals(FAKE_PNG)).toBe(true);
    expect(api.seen.downloads).toEqual([{ key: undefined }]); // the key never goes to the file host
  });

  it("records the request before contacting the provider", async () => {
    let atSubmit: unknown;
    const jobs = service({
      providers: {
        live: {
          submit: async (id) => {
            atSubmit = db.prepare("SELECT status, submissions, provider_job_id FROM jobs WHERE id = ?").get(id);
            return { providerJobId: "x" };
          },
          check: async () => ({ state: "queued" }),
        },
      },
    });
    await submitted(jobs, LIVE);
    expect(atSubmit).toEqual({ status: "submitting", submissions: 1, provider_job_id: null });
  });

  it("submits once for simultaneous and later duplicates of a request ID", async () => {
    const jobs = service();
    const id = randomUUID();
    const results = Array.from({ length: 5 }, () => jobs.create(id, LIVE));
    await Promise.all(results.map((result) => result.submission));
    expect(results.map((result) => result.created)).toEqual([true, false, false, false, false]);
    await jobs.create(id, LIVE).submission;
    await service().create(id, LIVE).submission;
    expect(api.seen.submissions).toHaveLength(1);
    expect(jobs.list(10).total).toBe(1);
  });

  it("refuses the same request ID with different settings", async () => {
    const jobs = service();
    const id = await submitted(jobs, LIVE);
    expect(() => jobs.create(id, { ...LIVE, prompt: "another" })).toThrow(JobConflict);
    expect(api.seen.submissions).toHaveLength(1);
  });

  it("treats a new ID as a new image, even for the same prompt", async () => {
    const jobs = service();
    await submitted(jobs, LIVE);
    await submitted(jobs, LIVE);
    expect(api.seen.submissions).toHaveLength(2);
    expect(jobs.list(10).total).toBe(2);
  });

  it("refuses live mode without a key", () => {
    const jobs = service({ providers: { demo: createDemoProvider(db, 0) } });
    expect(() => jobs.create(randomUUID(), LIVE)).toThrow(/isn't set up/);
    expect(jobs.list(10).total).toBe(0);
  });
});

describe("rejected and uncertain submissions", () => {
  it("fails clearly on rejection, without leaking the key", async () => {
    api.plan.submit = ["reject"];
    const jobs = service();
    const job = jobs.get(await submitted(jobs, LIVE))!;
    expect(job).toMatchObject({ status: "failed", canRecheck: false });
    expect(job.message).toContain("prompt was refused");
    expect(JSON.stringify(job)).not.toContain(TEST_KEY);
  });

  it("explains missing credits", async () => {
    api.plan.submit = ["no-credits"];
    const jobs = service();
    expect(jobs.get(await submitted(jobs, LIVE))!.message).toMatch(/enough credits/);
  });

  it("knows a request was never sent when the connection is refused", async () => {
    const closed = await startFakeMuapi();
    await closed.close();
    const jobs = service({ providers: { live: createMuapiProvider(TEST_KEY, closed.url) } });
    expect(jobs.get(await submitted(jobs, LIVE))).toMatchObject({ status: "failed", message: expect.stringMatching(/never sent/) });
  });

  it.each(["drop", "error", "no-id"] as const)("marks a submission unconfirmed after '%s' and never resends it", async (step) => {
    api.plan.submit = [step];
    const jobs = service();
    const id = await submitted(jobs, LIVE);
    expect(jobs.get(id)).toMatchObject({ status: "unconfirmed", canRecheck: false });
    jobs.recheck(id);
    await follow(jobs, id, 20);
    service({ pid: 999_999 }).recover();
    jobs.create(id, LIVE);
    expect(jobs.get(id)!.status).toBe("unconfirmed");
    expect(api.seen.submissions).toHaveLength(1);
  });

  it("finds an uncertain job again when the provider supports lookup", async () => {
    const demo = createDemoProvider(db, 5000, () => clock);
    const lossy = { ...demo, submit: async (...args: Parameters<typeof demo.submit>) => {
      await demo.submit(...args);
      throw new Error("connection lost after the provider accepted");
    } };
    const jobs = service({ providers: { demo: lossy } });
    const id = await submitted(jobs, DEMO);
    expect(jobs.get(id)!.status).toBe("unconfirmed");
    expect((await follow(jobs, id)).status).toBe("completed");
    expect(db.prepare("SELECT count(*) AS n FROM demo_jobs").get()).toEqual({ n: 1 });
  });
});

describe("status checks", () => {
  it("rides out temporary failures with growing delays", async () => {
    api.plan.check = ["error", "drop", "garbage", "unauthorized", "completed"];
    const jobs = service();
    const id = await submitted(jobs, LIVE);
    const waits: number[] = [];
    for (let i = 0; i < 4; i++) {
      clock = (db.prepare("SELECT next_check_at AS at FROM jobs WHERE id = ?").get(id) as { at: number }).at;
      await jobs.tick();
      waits.push((db.prepare("SELECT next_check_at AS at FROM jobs WHERE id = ?").get(id) as { at: number }).at - clock);
      expect(jobs.get(id)!.status).toBe("queued");
    }
    expect(waits).toEqual([2000, 4000, 8000, 16000]);
    expect(jobs.get(id)!.message).toMatch(/API key/);
    expect(await follow(jobs, id)).toMatchObject({ status: "completed", message: null });
    expect(api.seen.submissions).toHaveLength(1);
  });

  it("stops for good when the provider reports a failure", async () => {
    api.plan.check = ["failed"];
    const jobs = service();
    const id = await submitted(jobs, LIVE);
    const job = await follow(jobs, id);
    expect(job).toMatchObject({ status: "failed", canRecheck: false });
    expect(job.message).toMatch(/ran out of paint.*refunded/);
    clock += 3_600_000;
    await jobs.tick();
    expect(api.seen.checks).toBe(1);
  });

  it("combines simultaneous checks from several callers", async () => {
    api.plan.check = ["processing"];
    const first = service();
    const second = service();
    await submitted(first, LIVE);
    clock += 1000;
    await Promise.all([first.tick(), first.tick(), second.tick(), second.tick()]);
    expect(api.seen.checks).toBe(1);
  });

  it("keeps a finished image recoverable when it can't be downloaded", async () => {
    api.plan.image = [404];
    const jobs = service();
    const id = await submitted(jobs, LIVE);
    expect(await follow(jobs, id, 200)).toMatchObject({ status: "failed", canRecheck: true });
    api.plan.image = [200];
    expect(jobs.recheck(id)!.status).toBe("processing");
    expect((await follow(jobs, id)).status).toBe("completed");
    expect(api.seen.submissions).toHaveLength(1);
  });

  it("stops following a job after 24 hours but lets me check again", async () => {
    api.plan.check = ["processing"];
    const jobs = service();
    const id = await submitted(jobs, LIVE);
    clock += 25 * 3_600_000;
    await jobs.tick();
    expect(jobs.get(id)).toMatchObject({ status: "failed", canRecheck: true });
  });
});

describe("persistence", () => {
  const restart = (options = {}) => {
    db.close();
    db = openDb(dir);
    const jobs = service({ pid: 999_999, isAlive: () => false, ...options });
    jobs.recover();
    return jobs;
  };

  it("resumes a pending job after a restart", async () => {
    api.plan.check = ["processing", "completed"];
    const id = await submitted(service(), LIVE);
    const jobs = restart();
    expect((await follow(jobs, id)).status).toBe("completed");
    expect(api.seen.submissions).toHaveLength(1);
  });

  it("frees a check that a crashed process was holding", async () => {
    const id = await submitted(service(), LIVE);
    db.prepare("UPDATE jobs SET next_check_at = ?, owner_pid = 123 WHERE id = ?").run(clock + 120_000, id);
    const jobs = restart();
    await jobs.tick();
    expect(jobs.get(id)!.status).toBe("completed");
  });

  it("tells apart a crash before and during submission, and resends neither", async () => {
    const [before, during, busy] = [randomUUID(), randomUUID(), randomUUID()];
    const insert = db.prepare(
      `INSERT INTO jobs (id, input_hash, mode, model, prompt, aspect_ratio, status, submissions, tracking_since, owner_pid, created_at)
       VALUES (?, '', 'live', 'nano-banana', 'a', '1:1', 'submitting', ?, ?, ?, ?)`,
    );
    insert.run(before, 0, clock, 123, clock);
    insert.run(during, 1, clock, 123, clock);
    insert.run(busy, 1, clock, 456, clock);
    const jobs = restart({ isAlive: (pid: number) => pid === 456 });
    expect(jobs.get(before)).toMatchObject({ status: "failed", message: expect.stringMatching(/Nothing was charged/) });
    expect(jobs.get(during)!.status).toBe("unconfirmed");
    expect(jobs.get(busy)!.status).toBe("submitting"); // another running copy still owns it
    expect(api.seen.submissions).toHaveLength(0);
  });

  it("finishes an interrupted save without a second row or file", async () => {
    const jobs = service();
    const id = await submitted(jobs, LIVE);
    const save = vi.spyOn(ImageStorage.prototype, "save").mockImplementationOnce(function (this: ImageStorage, ...args) {
      ImageStorage.prototype.save.apply(this, args);
      throw new Error("power cut after the file was written");
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await follow(jobs, id)).status).toBe("completed");
    expect(save.mock.calls.length).toBeGreaterThan(1);
    save.mockRestore();
    log.mockRestore();
    expect(jobs.list(10).total).toBe(1);
    expect(readdirSync(path.join(dir, "images"))).toEqual([`${id}.png`]);
  });
});

describe("demo mode", () => {
  it("finishes at its stored time", async () => {
    const jobs = service();
    const id = await submitted(jobs, DEMO);
    clock += 4000;
    await jobs.tick();
    expect(jobs.get(id)!.status).toBe("processing");
    clock += 1500;
    await jobs.tick();
    expect(jobs.get(id)).toMatchObject({ status: "completed", width: 1024, height: 1024 });
    expect(api.seen.submissions).toHaveLength(0);
  });

  it("fails on request", async () => {
    const jobs = service();
    const id = await submitted(jobs, { ...DEMO, prompt: `a tile ${DEMO_FAILURE}` });
    expect(await follow(jobs, id)).toMatchObject({ status: "failed", message: expect.stringMatching(/on purpose/) });
  });
});

describe("deleting", () => {
  it("removes the image, keeps the others, and never lets the ID be used again", async () => {
    const jobs = service();
    const [first, second] = [await submitted(jobs, LIVE), await submitted(jobs, LIVE)];
    await follow(jobs, first);
    await follow(jobs, second);
    const file = jobs.image(first)!.path;
    expect(jobs.delete(first)).toBe(true);
    expect(existsSync(file)).toBe(false);
    expect(jobs.image(first)).toBeNull();
    expect(jobs.list(10).jobs.map((job) => job.id)).toEqual([second]);
    expect(existsSync(jobs.image(second)!.path)).toBe(true);
    expect(() => jobs.create(first, LIVE)).toThrow(JobGone);
    expect(api.seen.submissions).toHaveLength(2);
  });

  it("won't delete an image that is still being made", async () => {
    const jobs = service();
    const id = await submitted(jobs, DEMO);
    expect(() => jobs.delete(id)).toThrow(JobConflict);
  });
});

it("lists the newest first", async () => {
  const jobs = service();
  const ids: string[] = [];
  for (let i = 0; i < 3; i++) {
    ids.unshift(await submitted(jobs, DEMO));
    clock += i; // two of them share a timestamp
  }
  expect(jobs.list(2)).toMatchObject({ total: 3, jobs: [{ id: ids[0] }, { id: ids[1] }] });
});
