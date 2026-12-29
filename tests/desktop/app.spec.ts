import { expect, test as base, type Page } from "@playwright/test";
import Database from "better-sqlite3";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { networkInterfaces } from "node:os";
import path from "node:path";
import { inspectImage } from "../../src/lib/server/image";
import { expectLoaded, generate, history, picture, preview, prompt } from "../e2e/studio";
import { encodePng } from "../../src/lib/server/png";
import { makeLibrary } from "../support/fixtureLibrary";
import { startFakeMuapi, TEST_KEY } from "../support/fakeMuapi";
import { DesktopApp, DIALOGS, dialogWindow, EXECUTABLE, pressMainButton, screenshot, stored, xdotool } from "./desktopApp";

const test = base.extend<{ app: DesktopApp }>({
  app: async ({}, provide) => {
    const app = new DesktopApp();
    await provide(app);
    await app.dispose();
  },
});

const imageBytes = async (page: Page) => {
  const src = await picture(preview(page)).getAttribute("src");
  return Buffer.from(await page.evaluate(async (url) => Array.from(new Uint8Array(await (await fetch(url)).arrayBuffer())), src!));
};
const sha256 = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");

test("offline: quit while an image is pending, reopen, and get it once", async ({ app }) => {
  expect(Object.values(networkInterfaces()).flat().every((address) => address!.internal), "networking is off").toBe(true);
  app.configure({ AZULEJO_DEMO_DELAY_MS: "6000" });
  let page = await app.open();
  await page.getByRole("button", { name: "Try an example" }).click();
  await generate(page).dblclick();
  await expect(history(page)).toHaveAttribute("data-status", /queued|processing/);
  expect(await app.end(page)).toBe(0);
  expect(app.processes()).toEqual([]);
  expect(app.stored()).toEqual({ rows: 1, submissions: 1, images: 0 });

  page = await app.open();
  await expect(history(page)).toHaveAttribute("data-status", "completed");
  await expectLoaded(picture(preview(page)));
  expect(inspectImage(await imageBytes(page))).toMatchObject({ mime: "image/png", width: 1024 });
  expect(app.stored()).toEqual({ rows: 1, submissions: 1, images: 1 });
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => [...document.fonts].some((font) => font.status === "loaded")), "bundled fonts load").toBe(true);
  if (process.env.AZULEJO_SMOKE_OUTPUT) await page.screenshot({ path: path.join(process.env.AZULEJO_SMOKE_OUTPUT, "window.png") });

  // Reuse and delete, then check that the deletion lasts.
  await preview(page).getByRole("button", { name: "Reuse settings" }).click();
  await expect(prompt(page)).toHaveValue(/cobalt sun/);
  await preview(page).getByRole("button", { name: "Delete" }).click();
  await page.getByRole("dialog").getByRole("button", { name: /Delete/ }).click();
  await expect(history(page)).toHaveCount(0);
  expect(await app.end("SIGTERM")).toBe(0);
  expect(app.processes()).toEqual([]);
  page = await app.open();
  await expect(history(page)).toHaveCount(0);
  expect(app.stored()).toEqual({ rows: 0, submissions: 1, images: 0 });
});

test("a second launch returns to the first window", async ({ app }) => {
  const page = await app.open();
  const servers = () => app.processes().filter(({ command }) => command.startsWith("next-server")).length;
  expect(servers()).toBe(1);
  if (DIALOGS) {
    const id = await dialogWindow("^Open Generative AI$");
    xdotool("windowminimize", "--sync", id);
  }
  expect(await app.run([])).toBe(0);
  expect(servers()).toBe(1);
  if (DIALOGS) {
    await expect.poll(() => xdotool("getactivewindow", "getwindowname")).toBe("Open Generative AI");
    // This is what links the window to its menu entry and icon.
    const entry = /^StartupWMClass=(.+)$/m.exec(readFileSync("/usr/share/applications/open-generative-ai.desktop", "utf8"))![1];
    expect(execFileSync("xprop", ["-id", xdotool("getactivewindow"), "WM_CLASS"], { encoding: "utf8" })).toContain(`"${entry}"`);
  }
  await expect(generate(page)).toBeVisible();
});

test("works while another program uses port 4320", async ({ app }) => {
  const other = createServer((socket) => socket.end()).listen(4320, "127.0.0.1");
  await new Promise((resolve) => other.once("listening", resolve));
  const page = await app.open();
  expect(app.serverPort()).not.toBe(4320);
  await prompt(page).fill("a blue door");
  await generate(page).click();
  await expect(history(page)).toHaveAttribute("data-status", "completed");
  expect(await app.end(page)).toBe(0);
  expect(other.listening).toBe(true);
  other.close();
});

test("the window and server are locked down", async ({ app }) => {
  const page = await app.open();
  const processes = app.processes();
  expect(processes.some(({ command }) => command.includes("--no-sandbox"))).toBe(false);
  const renderers = processes.filter(({ command }) => command.includes("--type=renderer"));
  expect(renderers.length).toBeGreaterThan(0);
  for (const { status } of renderers) expect(status).toMatch(/^Seccomp:\s+2$/m); // Chromium's filter is active

  expect(await page.evaluate(() => [typeof (globalThis as Record<string, unknown>).require, typeof (globalThis as Record<string, unknown>).process])).toEqual(["undefined", "undefined"]);
  expect(await page.evaluate(() => window.open("azulejo://studio/") === null)).toBe(true);

  // The page can't reach the network, not even its own server directly.
  const base = `http://127.0.0.1:${app.serverPort()}`;
  for (const url of [`${base}/api/jobs`, "https://example.com/"]) {
    expect(await page.evaluate((target) => fetch(target, { mode: "no-cors" }).then(() => "reached", () => "blocked"), url)).toBe("blocked");
  }
  await page.evaluate(() => location.assign("https://example.com/"));
  await page.evaluate(() => location.assign("file:///etc/passwd")).catch(() => undefined);
  await page.waitForTimeout(500);
  expect(page.url()).toBe("azulejo://studio/");

  // Other programs on this computer can't use the server, not even its static files.
  const asset = await page.evaluate(() => document.querySelector("script[src]")!.getAttribute("src")!);
  for (const target of ["/", "/api/jobs", "/icon.svg", asset]) {
    expect((await fetch(base + target)).status, target).toBe(403);
    expect((await fetch(base + target, { headers: { "x-azulejo-launch": "guess" } })).status, target).toBe(403);
  }
  expect((await fetch(`${base}/api/jobs`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status).toBe(403);

  // Permissions: private folders, and only root may change the program.
  for (const file of [app.data, path.dirname(app.logFile), app.settings]) expect(statSync(file).mode & 0o077, file).toBe(0);
  expect(() => writeFileSync(path.join(path.dirname(EXECUTABLE), "probe"), "")).toThrow();
});

test("no process is left behind after a crash", async ({ app }) => {
  await app.open();
  await app.end("SIGKILL");
  await expect.poll(() => app.processes().map(({ command }) => command), { timeout: 10_000 }).toEqual([]);
  await app.open(); // and the leftover lock doesn't stop the next launch
});

test("live, against a simulated MuAPI: one submission, resumed after a restart", async ({ app }) => {
  const muapi = await startFakeMuapi();
  muapi.plan.check = ["processing"];
  app.configure({ MUAPI_API_KEY: TEST_KEY, MUAPI_BASE_URL: muapi.url });
  let page = await app.open();
  await page.getByRole("form").getByText("MuAPI Cloud", { exact: true }).click();
  await prompt(page).fill("a simulated image");
  await page.getByRole("button", { name: /^Generate/ }).dblclick();
  await expect(history(page)).toHaveAttribute("data-status", "processing");
  const secretless = [app.output, readFileSync(app.logFile, "utf8"), await page.content(), ...app.processes().flatMap(({ command, environment }) => [command, environment])];
  for (const text of secretless) expect(text).not.toContain(TEST_KEY);
  await app.end("SIGKILL");

  muapi.plan.check = ["completed"];
  page = await app.open();
  await expect(history(page)).toHaveAttribute("data-status", "completed");
  expect(muapi.seen.submissions).toHaveLength(1);
  expect(muapi.seen.submissions[0].key).toBe(TEST_KEY);
  expect(muapi.seen.downloads.every(({ key }) => key === undefined)).toBe(true);
  expect(app.stored()).toEqual({ rows: 1, submissions: 1, images: 1 });

  // An unanswered submission is kept as unconfirmed, and never sent again.
  muapi.plan.submit = ["drop"];
  await prompt(page).fill("an uncertain image");
  await page.getByRole("form").getByText("MuAPI Cloud", { exact: true }).click();
  await page.getByRole("button", { name: /^Generate/ }).click();
  await expect(history(page).first()).toHaveAttribute("data-status", "unconfirmed");
  await app.end(page);
  page = await app.open();
  await page.waitForTimeout(1500);
  await expect(history(page).first()).toHaveAttribute("data-status", "unconfirmed");
  expect(muapi.seen.submissions).toHaveLength(2);
  await app.end(page);
  await muapi.close();
});

test("imports a web library once, and leaves the original alone", async ({ app }) => {
  // The fixture is another profile's library, made by the app itself.
  const web = new DesktopApp();
  try {
    let page = await web.open();
    for (const text of ["first tile", "second tile"]) {
      await prompt(page).fill(text);
      await generate(page).click();
      await expect(history(page).filter({ hasText: text })).toHaveAttribute("data-status", "completed");
    }
    // While it is still running, so the newest rows are only in the write-ahead log.
    const before = readdirSync(path.join(web.data, "images")).map((name) => sha256(path.join(web.data, "images", name)));
    expect(existsSync(path.join(web.data, "azulejo.db-shm"))).toBe(true);

    const broken = path.join(web.home, "broken copy");
    await web.end(page);
    cpSync(web.data, broken, { recursive: true });
    rmSync(path.join(broken, "images", readdirSync(path.join(broken, "images"))[0]));
    expect(await app.run([`--import-library=${broken}`])).toBe(1);
    expect(app.output).toContain("is missing from the library");
    expect(readdirSync(path.dirname(app.data)).filter((name) => name.includes("import"))).toEqual([]);

    page = await web.open();
    const database = sha256(path.join(web.data, "azulejo.db"));
    expect(await app.run([`--import-library=${web.data}`])).toBe(0);
    expect(app.output).toContain("Imported 2 history entries and 2 images.");
    expect(sha256(path.join(web.data, "azulejo.db"))).toBe(database);
    expect(readdirSync(path.join(web.data, "images")).map((name) => sha256(path.join(web.data, "images", name)))).toEqual(before);
    expect(stored(web.data)).toEqual({ rows: 2, submissions: 2, images: 2 });
    expect(stored(app.data)).toEqual({ rows: 2, submissions: 2, images: 2 });

    for (let launch = 0; launch < 2; launch++) {
      page = await app.open();
      await expect(history(page)).toHaveCount(2);
      await expectLoaded(picture(preview(page)));
      await app.end(page);
    }
    expect(await app.run([`--import-library=${web.data}`])).toBe(1);
    expect(app.output).toContain("isn't empty");
    expect(stored(app.data)).toEqual({ rows: 2, submissions: 2, images: 2 });
  } finally {
    await web.dispose();
  }
});

test("an interrupted import leaves an empty library, and can be repeated", async ({ app }) => {
  const source = path.join(app.home, "web project", "data");
  const { width, height } = { width: 1200, height: 900 };
  const { db } = makeLibrary(source, 300, encodePng(width, height, randomBytes(width * height * 3)));
  const before = sha256(path.join(source, "azulejo.db"));
  const staging = () => (existsSync(path.dirname(app.data)) ? readdirSync(path.dirname(app.data)).filter((name) => name.includes(".import-")) : []);
  const copied = () => staging().flatMap((name) => (existsSync(path.join(path.dirname(app.data), name, "images")) ? readdirSync(path.join(path.dirname(app.data), name, "images")) : [])).length;

  const child = app.spawn([`--import-library=${source}`]);
  while (copied() < 5 && child.exitCode === null) await new Promise((resolve) => setTimeout(resolve, 2));
  child.kill("SIGKILL");
  await expect.poll(() => app.processes()).toEqual([]);
  expect(copied(), "it was stopped part of the way").toBeGreaterThan(0);
  expect(copied()).toBeLessThan(300);
  expect(existsSync(path.join(app.data, "azulejo.db"))).toBe(false);

  expect(await app.run([`--import-library=${source}`])).toBe(0);
  expect(staging()).toEqual([]);
  expect(stored(app.data)).toEqual({ rows: 300, submissions: 300, images: 300 });
  expect(sha256(path.join(source, "azulejo.db"))).toBe(before);
  db.close();
});

test("simulated MuAPI errors are explained, and never become a demo image", async ({ app }) => {
  const muapi = await startFakeMuapi();
  muapi.plan.submit = ["no-credits", "accept"];
  muapi.plan.check = ["error", "failed"];
  app.configure({ MUAPI_API_KEY: TEST_KEY, MUAPI_BASE_URL: muapi.url });
  const page = await app.open();
  await page.getByRole("form").getByText("MuAPI Cloud", { exact: true }).click();
  for (const [text, message] of [["no credits", /enough credits/], ["model failure", /ran out of paint/]] as const) {
    await prompt(page).fill(text);
    await page.getByRole("button", { name: /^Generate/ }).click();
    const entry = history(page).filter({ hasText: text });
    await expect(entry).toHaveAttribute("data-status", "failed");
    await expect(preview(page).getByText(message).first()).toBeVisible();
  }
  expect(muapi.seen.submissions).toHaveLength(2);
  expect(app.stored()).toEqual({ rows: 2, submissions: 2, images: 0 });
  await app.end(page);
  await muapi.close();
});

test("native dialogs: save an image, and retry after the server stops", async ({ app }) => {
  test.skip(!DIALOGS, "needs xdotool and a window manager; covered by the installed-package run");
  const page = await app.open();
  await prompt(page).fill("a saved tile");
  await generate(page).click();
  await expect(history(page)).toHaveAttribute("data-status", "completed");
  const target = path.join(app.home, "my saved image.png");
  await preview(page).getByRole("link", { name: "Download" }).click();
  const dialog = await dialogWindow("^Save image$");
  xdotool("key", "ctrl+a");
  xdotool("type", "--delay", "20", target);
  screenshot("save-image");
  xdotool("key", "Return"); // closes the list of suggestions
  await page.waitForTimeout(300);
  pressMainButton(dialog);
  await expect.poll(() => existsSync(target) && inspectImage(readFileSync(target))).toMatchObject({ mime: "image/png", width: 1024 });
  expect(readFileSync(target).equals(await imageBytes(page))).toBe(true);

  const port = app.serverPort();
  const server = app.processes().find(({ command }) => command.startsWith("next-server"))!;
  process.kill(server.pid, "SIGKILL");
  await expect.poll(() => fetch(`http://127.0.0.1:${port}/`).then(() => true, () => false)).toBe(false);
  await page.waitForTimeout(1000);
  xdotool("key", "Return"); // Try Again
  // The app reloads its page now, which can interrupt a question.
  await expect.poll(() => page.evaluate(() => fetch("/api/jobs").then((r) => r.status)).catch(() => 0)).toBe(200);
  await expect(history(page)).toHaveCount(1);
  expect(app.stored()).toEqual({ rows: 1, submissions: 1, images: 1 });
});

test("a library it can't open gives an error, not a blank window", async ({ app }) => {
  test.skip(!DIALOGS, "needs xdotool and a window manager; covered by the installed-package run");
  const page = await app.open();
  await app.end(page);
  const file = path.join(app.data, "azulejo.db");
  const good = readFileSync(file);
  writeFileSync(file, "this is not a database");
  const child = app.spawn();
  await expect.poll(() => readFileSync(app.logFile, "utf8")).toContain("can't open your library");
  await dialogWindow("^Open Generative AI$");
  expect(readFileSync(file, "utf8")).toBe("this is not a database"); // nothing was overwritten
  writeFileSync(file, good);
  xdotool("key", "Return"); // Try Again
  await expect.poll(() => app.processes().some(({ command }) => command.includes("--type=renderer"))).toBe(true);
  const ended = new Promise((resolve) => child.once("exit", resolve));
  child.kill("SIGTERM");
  await ended;
  new Database(file, { readonly: true }).close();
});
