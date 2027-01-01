import { test as base, expect, type Locator, type Page } from "@playwright/test";
import Database from "better-sqlite3";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { FAKE_PNG, startFakeMuapi, TEST_KEY, type FakeMuapi } from "../support/fakeMuapi";

const ROOT = path.resolve(__dirname, "../..");

/** A real production server on a free port, with its own temporary data folder. */
export class StudioServer {
  private child: ChildProcess | null = null;
  output = "";

  private constructor(
    readonly url: string,
    readonly dataDir: string,
    private readonly env: Record<string, string>,
  ) {}

  static async start(env: Record<string, string> = {}) {
    const port = await new Promise<number>((resolve) => {
      const probe = createServer().listen(0, "127.0.0.1", () => {
        const { port } = probe.address() as AddressInfo;
        probe.close(() => resolve(port));
      });
    });
    const studio = new StudioServer(`http://127.0.0.1:${port}`, mkdtempSync(path.join(tmpdir(), "azulejo-e2e-")), env);
    await studio.launch();
    return studio;
  }

  /** For the next launch. */
  set(env: Record<string, string>) {
    Object.assign(this.env, env);
  }

  async launch() {
    const child = spawn(
      process.execPath,
      ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", new URL(this.url).port],
      {
        cwd: ROOT,
        // An empty key also hides any real one in .env.local, so tests can never spend credits.
        env: { ...process.env, MUAPI_API_KEY: "", AZULEJO_DEMO_DELAY_MS: "2500", AZULEJO_DATA_DIR: this.dataDir, AZULEJO_TRAINING_FOLDER: path.join(this.dataDir, "training"), AZULEJO_PHOTOS_FOLDER: path.join(this.dataDir, "photos"), AZULEJO_GOOGLE_URL: "http://127.0.0.1:9", AZULEJO_VISION: "off", AZULEJO_FOOOCUS: path.join(this.dataDir, "no-fooocus.sock"), ...this.env },
      },
    );
    this.child = child;
    child.stdout.on("data", (chunk) => (this.output += chunk));
    child.stderr.on("data", (chunk) => (this.output += chunk));
    await expect
      .poll(() => fetch(`${this.url}/api/jobs`).then((r) => r.status, () => 0), { timeout: 20_000, message: this.output })
      .toBe(200);
  }

  /** SIGKILL by default: a crash, with no chance to tidy up. */
  async stop(signal: NodeJS.Signals = "SIGKILL") {
    const child = this.child;
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const closed = new Promise((resolve) => child.once("exit", resolve));
    child.kill(signal);
    await closed;
  }

  async dispose() {
    await this.stop();
    rmSync(this.dataDir, { recursive: true, force: true });
  }

  /** What was really stored, read straight from disk rather than through the app. */
  stored() {
    const db = new Database(path.join(this.dataDir, "azulejo.db"), { readonly: true });
    try {
      const count = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
      return {
        rows: count("SELECT count(*) AS n FROM jobs WHERE deleted_at IS NULL"),
        submissions: count("SELECT coalesce(sum(submissions), 0) AS n FROM jobs"),
        demoJobs: count("SELECT count(*) AS n FROM demo_jobs"),
        images: readdirSync(path.join(this.dataDir, "images")).length,
      };
    } finally {
      db.close();
    }
  }
}

export const test = base.extend<{ studio: StudioServer; live: { studio: StudioServer; muapi: FakeMuapi }; problems: string[]; /** Other hosts that a page may load pictures from. */ pictureHosts: string[] }>({
  pictureHosts: [[], { option: true }],
  studio: async ({}, provide) => {
    const studio = await StudioServer.start();
    await provide(studio);
    await studio.dispose();
  },
  live: async ({}, provide) => {
    const muapi = await startFakeMuapi();
    const studio = await StudioServer.start({ MUAPI_API_KEY: TEST_KEY, MUAPI_BASE_URL: muapi.url });
    await provide({ studio, muapi });
    expect(studio.output).not.toContain(TEST_KEY);
    await studio.dispose();
    await muapi.close();
  },
  // Any crash, console error or request to another site fails the test.
  problems: [
    async ({ context, pictureHosts }, provide) => {
      const problems: string[] = [];
      context.on("weberror", (error) => problems.push(error.error().message));
      context.on("console", (message) => {
        if (message.type() === "error" && !/Failed to load resource/.test(message.text())) problems.push(message.text());
      });
      context.on("request", (request) => {
        const { hostname, protocol } = new URL(request.url());
        if (pictureHosts.includes(hostname) && ["image", "media"].includes(request.resourceType())) return;
        if (protocol.startsWith("http") && hostname !== "127.0.0.1") problems.push(`outside request: ${request.url()}`);
      });
      // Their pictures aren't fetched in a test, so it doesn't depend on the internet.
      for (const host of pictureHosts) await context.route(`https://${host}/**`, (route) => route.fulfill({ contentType: "image/png", body: FAKE_PNG }));
      await provide(problems);
      expect(problems).toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

export const prompt = (page: Page) => page.getByLabel("Prompt", { exact: true });
export const generate = (page: Page) => page.getByRole("form").getByRole("button", { name: /^(Generate|Sending)/ });
export const preview = (page: Page) => page.getByRole("region", { name: "Preview" });
export const history = (page: Page) => page.getByRole("region", { name: "Recent images" }).getByRole("listitem");
export const picture = (scope: Locator) => scope.getByRole("img");

export async function expectLoaded(image: Locator) {
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate((node: HTMLImageElement) => node.complete && node.naturalWidth)).toBeGreaterThan(0);
}
