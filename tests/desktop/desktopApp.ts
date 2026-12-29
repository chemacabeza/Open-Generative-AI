import { chromium, expect, type Browser, type Page } from "@playwright/test";
import Database from "better-sqlite3";
import { execFileSync, spawn, type ChildProcess, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const EXECUTABLE = process.env.AZULEJO_APP!;

/** The packaged app, unmodified, with its own home folder. The folder name has spaces on purpose. */
export class DesktopApp {
  readonly home = mkdtempSync(path.join(tmpdir(), "azulejo smoke home "));
  readonly data = path.join(this.home, "my data", "open-generative-ai");
  readonly settings = path.join(this.home, "my config", "open-generative-ai", "config.env");
  readonly logFile = path.join(this.home, "my state", "open-generative-ai", "studio.log");
  /** Instead of the real default, which may have the developer's files. */
  readonly loras = path.join(this.home, "Drive", "LoRAs");
  readonly models = path.join(this.home, "Drive", "Models");
  /** Where the desktop finds installed programs. The system's own places if empty. */
  programs = "";
  output = "";
  private child: ChildProcess | null = null;
  private browser: Browser | null = null;
  private browserFolder: string | null = null;

  constructor(settings: Record<string, string> = {}) {
    mkdirSync(path.dirname(this.settings), { recursive: true });
    mkdirSync(path.join(this.home, "run"), { mode: 0o700 });
    this.configure(settings);
  }

  configure(settings: Record<string, string>) {
    const lines = Object.entries({ AZULEJO_DEMO_DELAY_MS: "3000", AZULEJO_VISION: "off", AZULEJO_LORA_FOLDER: this.loras, AZULEJO_MODEL_FOLDER: this.models, AZULEJO_TRAINING_FOLDER: path.join(this.home, "Drive", "Training"), AZULEJO_PHOTOS_FOLDER: path.join(this.home, "Drive", "Photos"), ...settings }).map(([name, value]) => `${name}=${value}\n`);
    writeFileSync(this.settings, lines.join(""), { mode: 0o600 });
  }

  /** Makes a script the default browser, which only writes down the addresses it gets. */
  recordBrowser() {
    this.browserFolder = mkdtempSync(path.join(tmpdir(), "azulejo-browser-")); // xdg-open can't handle spaces here
    const seen = path.join(this.browserFolder, "opened");
    const script = path.join(this.browserFolder, "browser");
    writeFileSync(seen, "");
    writeFileSync(script, `#!/bin/sh\nprintf '%s\\n' "$1" >> ${seen}\n`, { mode: 0o700 });
    // Desktops use the entry. Without one, as in the tests, xdg-open uses BROWSER.
    const applications = path.join(this.home, "my data", "applications");
    mkdirSync(applications, { recursive: true });
    writeFileSync(path.join(applications, "test-browser.desktop"), `[Desktop Entry]\nType=Application\nName=Test Browser\nExec=${script} %u\nMimeType=x-scheme-handler/https;inode/directory;\n`);
    writeFileSync(path.join(this.home, "my config", "mimeapps.list"), "[Default Applications]\nx-scheme-handler/https=test-browser.desktop\ninode/directory=test-browser.desktop\n");
    return () => readFileSync(seen, "utf8").split("\n").filter(Boolean);
  }

  spawn(args: string[] = []): ChildProcessWithoutNullStreams {
    const env: Record<string, string> = {
      PATH: "/usr/bin:/bin", // no Node.js or npm of the developer's
      ...(this.programs && { XDG_DATA_DIRS: this.programs }),
      DISPLAY: process.env.DISPLAY!,
      HOME: this.home,
      LANG: "C.UTF-8",
      XDG_DATA_HOME: path.join(this.home, "my data"),
      XDG_CONFIG_HOME: path.join(this.home, "my config"),
      XDG_STATE_HOME: path.join(this.home, "my state"),
      XDG_CACHE_HOME: path.join(this.home, "my cache"),
      XDG_RUNTIME_DIR: path.join(this.home, "run"),
      MUAPI_API_KEY: "from-the-shell-must-be-ignored",
      ...(this.browserFolder && { BROWSER: path.join(this.browserFolder, "browser") }),
      ...(KEYRING && { XDG_CURRENT_DESKTOP: "GNOME", DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS! }),
      ...(process.env.XAUTHORITY && { XAUTHORITY: process.env.XAUTHORITY }),
    };
    const child = spawn(EXECUTABLE, args, { cwd: "/", env: env as NodeJS.ProcessEnv });
    child.stdout.on("data", (chunk) => (this.output += chunk));
    child.stderr.on("data", (chunk) => (this.output += chunk));
    return child;
  }

  async run(args: string[]) {
    const child = this.spawn(args);
    return new Promise<number | null>((resolve) => child.once("exit", resolve));
  }

  /** Opens the app and attaches to its window. The debugging port exists only because the test asks for it. */
  async open(): Promise<Page> {
    this.output = "";
    this.child = this.spawn(["--remote-debugging-port=0"]);
    let endpoint = "";
    await expect.poll(() => (endpoint = /DevTools listening on (ws:\S+)/.exec(this.output)?.[1] ?? ""), { message: "the app starts" }).not.toBe("");
    this.browser = await chromium.connectOverCDP(endpoint, { noDefaults: true }); // otherwise it would take over downloads
    let page: Page | undefined;
    await expect.poll(() => (page = this.browser!.contexts()[0]?.pages().find((each) => each.url().startsWith("azulejo:"))) !== undefined, { message: "the window opens" }).toBe(true);
    await expect(page!.getByRole("form").getByRole("button", { name: /^Generate/ })).toBeVisible();
    return page!;
  }

  get pid() {
    return this.child!.pid!;
  }

  /** Ends the app and reports its exit code. By default, as if the user closed the window. */
  async end(how: Page | NodeJS.Signals) {
    const child = this.child!;
    const ended = new Promise<number | null>((resolve) => child.once("exit", resolve));
    if (typeof how === "string") child.kill(how);
    else await how.close().catch(() => undefined);
    const code = await ended;
    await this.browser?.close().catch(() => undefined);
    return code;
  }

  /** Every process of this app, recognized by its private home folder. */
  processes() {
    const found: { pid: number; command: string; environment: string; status: string }[] = [];
    for (const pid of readdirSync("/proc").filter((name) => /^\d+$/.test(name))) {
      try {
        const read = (name: string) => readFileSync(`/proc/${pid}/${name}`, "utf8").replaceAll("\0", " ");
        const environment = read("environ");
        if (environment.includes(this.home)) found.push({ pid: Number(pid), command: read("cmdline"), environment, status: read("status") });
      } catch {
        // It ended, or belongs to someone else.
      }
    }
    return found.filter(({ status }) => !/^State:\s+Z/m.test(status));
  }

  serverPort() {
    return Number(/http:\/\/127\.0\.0\.1:(\d+)/.exec(readFileSync(this.logFile, "utf8").split("Next.js").at(-1)!)![1]);
  }

  stored() {
    return stored(this.data);
  }

  async dispose() {
    await expect
      .poll(() => {
        const left = this.processes();
        for (const { pid } of left) {
          try {
            process.kill(pid, "SIGKILL");
          } catch {}
        }
        return left.length;
      })
      .toBe(0);
    rmSync(this.home, { recursive: true, force: true });
    if (this.browserFolder) rmSync(this.browserFolder, { recursive: true, force: true });
  }
}

export function stored(dataDir: string) {
  const db = new Database(path.join(dataDir, "azulejo.db"), { readonly: true });
  try {
    const count = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
    return {
      rows: count("SELECT count(*) AS n FROM jobs WHERE deleted_at IS NULL"),
      submissions: count("SELECT coalesce(sum(submissions), 0) AS n FROM jobs"),
      images: readdirSync(path.join(dataDir, "images")).length,
    };
  } finally {
    db.close();
  }
}

// The container has a keyring of its own. Outside it, the user's must not be touched.
export const KEYRING = Boolean(process.env.AZULEJO_SMOKE_KEYRING);
// Native dialogs and window management need these tools, which the container has.
export const DIALOGS = Boolean(process.env.AZULEJO_SMOKE_DIALOGS);
export const xdotool = (...args: string[]) => execFileSync("xdotool", args, { encoding: "utf8" }).trim();
/** The whole screen, including native dialogs. */
export const screenshot = (name: string) => execFileSync("scrot", ["-o", path.join(process.env.AZULEJO_SMOKE_OUTPUT!, `${name}.png`)]);
/** Presses the file dialog's main button, at the bottom right. */
export function pressMainButton(id: string) {
  const [, width, height] = /WIDTH=(\d+)\s+HEIGHT=(\d+)/.exec(xdotool("getwindowgeometry", "--shell", id))!;
  xdotool("mousemove", "--window", id, String(Number(width) - 50), String(Number(height) - 25), "click", "1");
}
export async function dialogWindow(title: string) {
  let id = "";
  await expect
    .poll(() => {
      try {
        return (id = xdotool("search", "--onlyvisible", "--name", title).split("\n").at(-1)!);
      } catch {
        return "";
      }
    }, { message: `the "${title}" window appears` })
    .not.toBe("");
  xdotool("windowactivate", "--sync", id);
  return id;
}
