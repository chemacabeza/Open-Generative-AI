import { expect, test as base, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { inspectImage } from "../../src/lib/server/image";
import { expectLoaded, generate, history, picture, preview, prompt } from "../e2e/studio";
import { fakeCheckpoint, TENSORS } from "../support/fakeCheckpoint";
import { fakeLora } from "../support/fakeLora";
import { FakeOllama } from "../support/fakeOllama";
import { FakeCivitai, FakeHub } from "../support/fakeRemote";
import { RECOMMENDED } from "../../src/lib/recommended";
import { SDXL } from "../../src/lib/server/hub/sdxl-local.cjs";
import { publishedSdxl } from "../support/sdxlWorker";
import { DesktopApp, DIALOGS, dialogWindow, KEYRING, pressMainButton, screenshot, xdotool } from "./desktopApp";

const MODEL = process.env.AZULEJO_SMOKE_MODEL;
const SECOND = process.env.AZULEJO_SMOKE_SECOND;
const LORA = process.env.AZULEJO_SMOKE_LORA;
const PROMPT = "A cobalt ceramic vase on a sunlit windowsill";

const test = base.extend<{ app: DesktopApp }>({
  app: async ({}, provide) => {
    const app = new DesktopApp();
    await provide(app);
    await app.dispose();
  },
});
test.describe.configure({ mode: "default" }); // one after another: there is one graphics card

/** What adding a file in Settings saves. The file picker itself is covered by the test that uses it. */
function register(app: DesktopApp, file: string, family: "sd1" | "sdxl", device = "auto") {
  const { size, mtimeMs } = statSync(file);
  mkdirSync(path.join(app.data, "models"), { recursive: true });
  const id = "22222222-2222-4222-8222-222222222222";
  const entry = { id, name: path.basename(file, ".safetensors"), path: file, family, size, modified: mtimeMs };
  writeFileSync(path.join(app.data, "models/models.json"), JSON.stringify({ device, models: [entry] }));
}
const engines = (app: DesktopApp) => app.processes().filter(({ command }) => command.includes("sd-cli"));

test("real engine: an unusable model fails with an explanation, not a demo image", async ({ app }) => {
  register(app, fakeCheckpoint(path.join(app.home, "my models", "no weights.safetensors")), "sd1");
  const page = await app.open();
  await expect(page.getByRole("radio", { name: "Local AI" })).toBeChecked();
  await expect(page.getByText("512 × 512 pixels")).toBeVisible();
  await prompt(page).fill(PROMPT);
  await generate(page).click();
  await expect(history(page)).toHaveAttribute("data-status", "failed");
  await expect(preview(page).getByRole("button", { name: "Generate again" })).toBeVisible();
  expect(app.stored()).toEqual({ rows: 1, submissions: 1, images: 0 });
  await expect(history(page)).toContainText("Local AI");
  await app.end(page);
});

const library = (page: Page) => page.getByRole("dialog", { name: "Model Library" });
const openLibrary = async (page: Page, tab = "Installed") => {
  await page.getByRole("form").getByText("Local AI", { exact: true }).click();
  await page.getByRole("button", { name: /^(Open )?Model Library$/ }).click();
  await library(page).getByRole("tab", { name: tab }).click();
  return library(page);
};

test("library and settings: files, folders, device and keys", async ({ app }) => {
  const file = fakeCheckpoint(path.join(app.home, "my models", "small vase.safetensors"));
  const page = await app.open();
  const shown = await openLibrary(page);

  // The page can't add a file by itself, even if it pretends the picker did.
  const status = await page.evaluate(
    (paths) => fetch("/api/local/models", { method: "POST", headers: { "x-azulejo-picked": "1" }, body: JSON.stringify({ paths }) }).then((r) => r.status),
    [file],
  );
  expect(status).toBe(403);

  if (DIALOGS) {
    // Closing the file window adds nothing, starts nothing and doesn't open it again.
    await shown.getByRole("button", { name: "Add files…" }).click();
    await dialogWindow("^Add models$");
    xdotool("key", "Escape");
    await expect(shown.getByText(/Nothing was chosen/)).toBeVisible();
    await page.waitForTimeout(1000);
    expect(() => xdotool("search", "--onlyvisible", "--name", "^Add models$")).toThrow();
    await shown.getByRole("tab", { name: "Downloads" }).click();
    await expect(shown.getByText("No downloads yet.")).toBeVisible();
    await shown.getByRole("tab", { name: "Installed" }).click();

    await shown.getByRole("button", { name: "Add files…" }).click();
    const picker = await dialogWindow("^Add models$");
    xdotool("type", "--delay", "20", file); // typing a path opens the location field
    await page.waitForTimeout(500);
    screenshot("add-models");
    pressMainButton(picker);
  } else {
    await shown.getByLabel("Or type a folder’s path").fill(path.dirname(file));
    await shown.getByRole("button", { name: "Add folder" }).click();
    await shown.getByRole("button", { name: "Add and use small vase" }).click();
    await openLibrary(page);
  }
  await shown.getByRole("button", { name: "Use small vase" }).click();
  await expect(page.getByText("512 × 512 pixels")).toBeVisible();
  await openLibrary(page);
  await shown.getByRole("button", { name: "Remove small vase" }).click();
  await page.getByRole("dialog", { name: "Remove small vase?" }).getByRole("button", { name: "Remove" }).click();
  await expect(shown.getByRole("button", { name: "Remove small vase" })).toHaveCount(0);
  expect(existsSync(file)).toBe(true);
  await shown.getByRole("button", { name: "Close" }).click();

  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  for (const text of ["No key yet.", "Hugging Face: no token.", "Civitai: no key."]) await expect(settings.getByText(text)).toBeVisible();
  await settings.getByLabel("Run on").selectOption("CPU");
  await expect(() => expect(readFileSync(path.join(app.data, "models/models.json"), "utf8")).toContain('"device": "CPU"')).toPass();
  await page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);
  await app.end(page);
});

test("scan: finds a model, adds it once, and starts with it after a restart", async ({ app }) => {
  const models = path.join(app.home, "Fooocus/models");
  fakeCheckpoint(path.join(models, "a first one.safetensors"));
  const file = fakeCheckpoint(path.join(models, "checkpoints/blue vase.safetensors"), TENSORS.sdxl);
  fakeCheckpoint(path.join(models, "half.safetensors"), TENSORS.sd1, 10);
  fakeLora(path.join(models, "loras/style.safetensors"));
  let page = await app.open();
  const saved = () => JSON.parse(readFileSync(path.join(app.data, "models/models.json"), "utf8")) as { selected: string; models: { id: string; path: string }[] };

  let shown = await openLibrary(page);
  await expect(shown.getByText("3 other model files found")).toBeVisible();
  await expect(shown.getByText(/incomplete or damaged/)).toBeVisible();
  await expect(shown.getByText("1 LoRA on this computer.")).toBeVisible();
  await shown.getByRole("button", { name: "Add and use a first one" }).click();
  await expect(page.getByText("512 × 512 pixels")).toBeVisible();
  shown = await openLibrary(page, "Local LoRAs");
  await expect(shown.getByText("It doesn’t work with a first one.")).toBeVisible();
  await shown.getByRole("tab", { name: "Installed" }).click();
  await shown.getByRole("button", { name: "Add and use blue vase" }).click();
  await expect(page.getByText("1024 × 1024 pixels")).toBeVisible();
  await expect(page.getByLabel("Local AI status")).toContainText("Ready");

  shown = await openLibrary(page);
  await shown.getByRole("button", { name: "Scan local models" }).click();
  await expect(shown.getByText("1 other model file found")).toBeVisible();
  expect(saved().models.map((model) => model.path).sort()).toEqual([path.join(models, "a first one.safetensors"), file].sort());

  // The page can't name a file, only a scan result.
  const status = await page.evaluate((id) => fetch("/api/local/scan", { method: "PUT", body: JSON.stringify({ id }) }).then((r) => r.status), file);
  expect(status).toBe(400);
  await app.end(page);

  page = await app.open();
  await expect(page.getByLabel("Model", { exact: true })).toHaveValue(saved().models.find((model) => model.path === file)!.id);
  await expect(page.getByText("1024 × 1024 pixels")).toBeVisible();
  await page.getByLabel("Model", { exact: true }).selectOption("a first one");
  await expect.poll(() => saved().models.find(({ id }) => id === saved().selected)!.path).toContain("a first one");
  expect(existsSync(file)).toBe(true);
  await app.end(page);
});

test("Civitai: imports, matches and installs a batch after one approval, then works offline", async ({ app }) => {
  const civitai = await new FakeCivitai().start();
  try {
    const bytes = (seed: string) => readFileSync(fakeLora(path.join(app.home, "source", `${seed}.safetensors`), seed));
    civitai.models = [1, 2, 3].map((id) => ({ id, name: "emma", versions: [{ id: id * 10, name: "V1", files: [{ id: id * 100, bytes: bytes(`s${id}`) }] }] }));
    fakeCheckpoint(path.join(app.home, "Fooocus/models/base.safetensors"), TENSORS.sdxl);
    fakeLora(path.join(app.home, "Projects/LoRAs/mine.safetensors"), "s1");
    mkdirSync(path.join(app.home, "Downloads"));
    writeFileSync(path.join(app.home, "Downloads/maker-civitai-loras.json"), JSON.stringify({ creator: "maker", models: [{ modelId: 1, name: "emma" }] }));
    app.configure({ AZULEJO_CIVITAI_URL: civitai.url, CIVITAI_API_KEY: civitai.key });
    let page = await app.open();
    let shown = await openLibrary(page);
    await shown.getByRole("button", { name: "Add and use base" }).click();
    shown = await openLibrary(page, "My Civitai LoRAs");
    await expect(shown.getByRole("button", { name: /^Install 3 missing/ })).toBeVisible();
    await shown.getByRole("button", { name: /^Scan .*Projects\/LoRAs$/ }).click();
    await shown.getByRole("button", { name: /^Install 2 missing LoRAs · / }).click();
    expect(civitai.downloads).toBe(0);
    await shown.getByRole("button", { name: /^Approve and install 2 LoRAs/ }).click();
    await expect(shown.getByText("2 of 2 ready")).toBeVisible();
    await app.end(page);
    expect(readFileSync(app.logFile, "utf8")).not.toContain(civitai.key);

    civitai.stop();
    page = await app.open();
    shown = await openLibrary(page, "My Civitai LoRAs");
    await expect(shown.getByText(/can't be reached.*out of date/)).toBeVisible();
    await expect(shown.getByText("Nothing is missing that can be installed.")).toBeVisible();
    await expect(shown.getByRole("list", { name: "LoRAs" }).getByText("Installed", { exact: true })).toHaveCount(3);
    await app.end(page);
  } finally {
    civitai.stop();
  }
});

for (const how of ["mouse", "keyboard"] as const) {
  test(`Hugging Face: links open the default browser once, by ${how}`, async ({ app }) => {
    const hub = await new FakeHub().start();
    try {
      const [repo, revision, file] = ["black-forest-labs/FLUX.1-schnell", "0123456789abcdef0123456789abcdef01234567", "text encoder/model-00001-of-00002.safetensors"];
      hub.repos = [{ id: repo, sha: revision, gated: "auto", files: { "ae.safetensors": 335304388, [file]: 5e9 } }];
      app.configure({ AZULEJO_HUB_URL: hub.url });
      const opened = app.recordBrowser();
      const page = await app.open();
      const shown = await openLibrary(page, "Hugging Face");
      await shown.getByRole("searchbox", { name: "Search Hugging Face" }).fill(repo);
      await shown.getByRole("button", { name: "Search", exact: true }).click();
      const press = async (name: string) => {
        const link = shown.getByRole("link", { name, exact: true });
        await (how === "keyboard" ? link.press("Enter") : link.dblclick()); // a double click is one request
      };
      const at = `${repo}/%/${revision}/text%20encoder/model-00001-of-00002.safetensors`;
      const expected = [`https://huggingface.co/${at.replace("%", "resolve")}?download=true`, `https://huggingface.co/${at.replace("%", "blob")}`, "https://huggingface.co/login", `https://huggingface.co/${repo}`];
      for (const [index, name] of [`Download in browser: ${file}`, file, "Sign in", "Request access"].entries()) {
        await press(name);
        await expect.poll(opened).toEqual(expected.slice(0, index + 1));
        await expect(shown.getByText(index === 0 ? /Sent to your browser/ : "Opened in your browser.")).toBeVisible();
      }
      await page.screenshot({ path: path.join(process.env.AZULEJO_SMOKE_OUTPUT!, `links-${how}.png`) });

      // The page can't make the shell open anything else, by asking it or with a window of its own.
      const link = { action: "download", repo, revision, path: file };
      const answers = await page.evaluate(
        (bodies) => Promise.all(bodies.map((body) => fetch("/desktop/open-link", { method: "POST", body: JSON.stringify(body) }).then((r) => r.status))),
        [{ ...link, path: "../../../login" }, { ...link, revision: "main" }, { ...link, repo: "evil.example/x/y" }, { ...link, action: "open" }, { url: "https://evil.example/" }, "https://evil.example/", null],
      );
      expect(answers).toEqual([400, 400, 400, 400, 400, 400, 400]);
      const framed = await page.evaluate(
        (body) =>
          new Promise((resolve) => {
            window.addEventListener("message", ({ data }) => resolve(data), { once: true });
            const frame = document.createElement("iframe");
            frame.sandbox.add("allow-scripts"); // an origin of its own, like foreign content would have
            frame.srcdoc = `<script>fetch("azulejo://studio/desktop/open-link", { method: "POST", mode: "no-cors", body: ${JSON.stringify(JSON.stringify(body))} }).then(() => "answered", () => "refused").then((answer) => parent.postMessage(answer, "*"))</script>`;
            document.body.append(frame);
          }),
        link,
      );
      expect(framed).toBe("refused");
      await page.evaluate((url) => {
        for (const bad of ["https://evil.example/", "file:///etc/passwd", "https://huggingface.co/settings/tokens?x=1", "https://huggingface.co/settings/profile", `${url}&token=x`, url.replace("https://", "https://user:pass@")]) window.open(bad);
      }, expected[0]);
      await page.waitForTimeout(1000);
      expect(opened()).toEqual(expected);
      await expect(shown).toBeVisible();
      await expect(shown.getByRole("list", { name: "Files" }).getByRole("listitem")).toHaveCount(2);
      expect(hub.storage.requests.every(({ range }) => range)).toBe(true);
      expect(existsSync(path.join(app.data, "models/downloads.json"))).toBe(false);
      await app.end(page);
    } finally {
      hub.stop();
    }
  });
}

test("models on Hugging Face: one approval, more while they download, a restart in between, and the models folder", async ({ app }) => {
  const hub = await new FakeHub().start();
  try {
    const [, turbo, sd15, dream, flux] = RECOMMENDED;
    // The last one isn't among the suggested models. It is found by searching.
    const found = { name: "RealVisXL V5.0", repo: "SG161222/RealVisXL_V5.0", file: "RealVisXL_V5.0_fp16.safetensors" };
    const wanted = [turbo, sd15, dream, found];
    hub.repos = wanted.map(({ repo, file, name }) => ({ id: repo, sha: "a".repeat(40), files: { [file]: readFileSync(fakeCheckpoint(path.join(app.home, "source", file), { ...(name === sd15.name || name === dream.name ? TENSORS.sd1 : TENSORS.sdxl), [name]: [20_000] })) } }));
    hub.repos.push({ id: flux.repo, sha: "a".repeat(40), gated: "auto", files: { [flux.file]: Buffer.from("gated") } });
    const content = ({ repo, file }: { repo: string; file: string }) => hub.repos.find(({ id }) => id === repo)!.files[file] as Buffer;
    app.configure({ AZULEJO_HUB_URL: hub.url });
    const opened = app.recordBrowser();
    let page = await app.open();
    let shown = await openLibrary(page, "Hugging Face");
    const count = (name: string) => shown.getByLabel("Model counts").locator("div").filter({ hasText: name }).locator("dd");
    await expect(count("Available")).toHaveText("4");
    await expect(count("Need access")).toHaveText("1");
    await shown.getByRole("button", { name: "Open models folder" }).click();
    await expect(shown.getByRole("alert")).toContainText(`${app.models} is created with the first download.`);
    for (const { file } of wanted) hub.behave(file, { hold: 1000 });

    // One is started. The others are added while it downloads.
    await shown.getByRole("checkbox", { name: `Select ${turbo.name}` }).check();
    await shown.getByRole("button", { name: "Download selected models (1)" }).click();
    await page.getByRole("dialog", { name: "Download 1 model?" }).getByRole("button", { name: "Confirm download" }).click();
    await expect(count("Downloading")).toHaveText("1");
    await expect(count("Available")).toHaveText("3");
    await shown.getByRole("button", { name: "Download all compatible models" }).click();
    await page.getByRole("dialog", { name: "Download 3 models?" }).getByRole("button", { name: "Confirm download" }).click();
    await expect(shown.getByRole("list", { name: "Models", exact: true }).getByRole("progressbar")).toHaveCount(4);
    // Two at a time, stopped after 1000 bytes. The others wait. The overall bar is their sum.
    const bar = (name: string) => shown.getByRole("progressbar", { name, exact: true }).evaluate((node: HTMLProgressElement) => [node.value, node.max]);
    const sizes = wanted.map((each) => content(each).length);
    for (const [at, { name }] of wanted.entries()) await expect.poll(() => bar(`${name} progress`)).toEqual([at < 2 ? 1000 : 0, sizes[at]]);
    await expect.poll(() => bar("Overall progress")).toEqual([2000, sizes.reduce((sum, size) => sum + size, 0)]);
    await expect.poll(() => readdirSync(app.models, { recursive: true }).filter((name) => String(name).endsWith(".part")).length).toBe(2);

    // The button answers when nothing is left, and starts nothing twice.
    await shown.getByRole("button", { name: "Download all compatible models" }).click();
    const panel = page.getByRole("dialog", { name: "No new models to download" });
    await expect(panel.getByRole("button", { name: "Discover more models" })).toBeEnabled();
    await page.screenshot({ path: path.join(process.env.AZULEJO_SMOKE_OUTPUT!, "catalog-status.png") });
    await panel.getByRole("button", { name: "Close" }).click();
    expect(JSON.parse(readFileSync(path.join(app.data, "models/downloads.json"), "utf8"))).toHaveLength(4);
    await shown.getByRole("button", { name: "Open models folder" }).click();
    // Without a session bus, Electron may start the file manager in two ways for one call.
    await expect.poll(() => [...new Set(opened().map((each) => decodeURI(each).replace("file://", "").replace(/\/$/, "")))]).toEqual([app.models]);
    await app.end(page);

    for (const { file } of wanted) hub.behave(file, {});
    page = await app.open();
    shown = await openLibrary(page, "Hugging Face");
    await expect(shown.getByRole("button", { name: /^Use model/ })).toHaveCount(4);
    await expect(count("Installed")).toHaveText("4");
    await page.screenshot({ path: path.join(process.env.AZULEJO_SMOKE_OUTPUT!, "catalog.png") });
    for (const each of wanted) expect(readFileSync(path.join(app.models, each.repo.replace("/", "--"), each.file)).equals(content(each))).toBe(true);
    // Those that had started went on from where they were.
    expect(hub.storage.requests.filter(({ range }) => range === "bytes=1000-")).toHaveLength(2);
    await app.end(page);
  } finally {
    hub.stop();
  }
});

test("Hugging Face account: connecting makes a restricted model available, and nothing shows the token", async ({ app }) => {
  const hub = await new FakeHub().start();
  try {
    const flux = RECOMMENDED[4];
    hub.repos = [{ id: flux.repo, sha: "a".repeat(40), gated: "auto", files: { [flux.file]: readFileSync(fakeCheckpoint(path.join(app.home, "source", flux.file))) } }];
    app.configure({ AZULEJO_HUB_URL: hub.url });
    const opened = app.recordBrowser();
    const page = await app.open();
    let shown = await openLibrary(page, "Hugging Face");
    const account = (from = shown) => from.getByRole("region", { name: "Hugging Face account" });
    const count = (name: string) => shown.getByLabel("Model counts").locator("div").filter({ hasText: name }).locator("dd");
    await expect(count("Need access")).toHaveText("1");
    await account().getByRole("link", { name: "Create access token" }).click();
    await expect.poll(opened).toEqual(["https://huggingface.co/settings/tokens"]);
    await account().getByRole("button", { name: "Connect to Hugging Face" }).click();
    const dialog = page.getByRole("dialog", { name: "Connect to Hugging Face" });
    const input = dialog.getByLabel("Access token", { exact: true });
    await input.fill("hf_wrong_token");
    await dialog.getByRole("button", { name: "Save and validate" }).click();
    await expect(dialog.getByRole("alert")).toContainText("didn't accept this token");
    const kept = path.join(path.dirname(app.settings), "hugging-face-token");
    expect(existsSync(kept)).toBe(false);
    await input.fill(hub.token);
    await page.keyboard.press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect(account()).toContainText("Hugging Face is connected.");
    await expect(count("Available")).toHaveText("1");
    await account().getByRole("button", { name: "Validate connection" }).click();
    await expect(account()).toContainText("Connected as tester.");
    expect(existsSync(kept)).toBe(KEYRING);
    if (KEYRING) {
      expect(readFileSync(kept).includes(hub.token)).toBe(false);
      expect(statSync(kept).mode & 0o777).toBe(0o600);
    }
    expect(readFileSync(app.settings, "utf8").includes(hub.token)).toBe(!KEYRING);
    expect(await page.content()).not.toContain(hub.token);
    await page.screenshot({ path: path.join(process.env.AZULEJO_SMOKE_OUTPUT!, "account.png") });
    await app.end(page);

    // It survives a restart, and can be removed.
    const again = await app.open();
    shown = await openLibrary(again, "Hugging Face");
    await expect(account()).toContainText("Hugging Face is connected.");
    await account().getByRole("button", { name: "Disconnect account" }).click();
    await again.getByRole("dialog", { name: "Disconnect Hugging Face?" }).getByRole("button", { name: "Disconnect", exact: true }).click();
    await expect(account()).toContainText("Hugging Face isn’t connected.");
    await expect(count("Need access")).toHaveText("1");
    expect(existsSync(kept)).toBe(false);
    expect(readFileSync(app.settings, "utf8")).not.toContain(hub.token);
    await app.end(again);
    expect(readFileSync(app.logFile, "utf8")).not.toContain(hub.token);
    expect(hub.storage.requests.every(({ authorization }) => authorization === undefined)).toBe(true);
  } finally {
    hub.stop();
  }
});

for (const how of ["mouse", "keyboard"] as const) {
  test(`Hugging Face: installs a checkpoint without the browser, by ${how}, and keeps it offline`, async ({ app }) => {
    const hub = await new FakeHub().start();
    try {
      const [repo, file] = ["maker/porcelain", "porcelain xl.safetensors"];
      const bytes = readFileSync(fakeCheckpoint(path.join(app.home, "source.safetensors"), TENSORS.sdxl));
      hub.repos = [{ id: repo, sha: "a".repeat(40), files: { [file]: bytes } }];
      app.configure({ AZULEJO_HUB_URL: hub.url });
      const opened = app.recordBrowser();
      let page = await app.open();
      const shown = await openLibrary(page, "Hugging Face");
      await shown.getByRole("searchbox", { name: "Search Hugging Face" }).fill(repo);
      await page.keyboard.press("Enter");
      const press = async (name: string, role: "button" | "link" = "button") => {
        const control = shown.getByRole(role, { name, exact: true });
        await (how === "keyboard" ? control.press("Enter") : control.click());
      };
      await press(`More for ${file}`);
      await press(`Download in browser: ${file}`, "link");
      await expect.poll(opened).toHaveLength(1);
      await press(`Download to Local Models: ${file}`);
      await expect(shown.getByText(path.join(app.models, "maker--porcelain", file), { exact: true })).toBeVisible();
      if (DIALOGS && how === "mouse") {
        const downloaded = path.join(app.home, "from the browser.safetensors");
        copyFileSync(path.join(app.home, "source.safetensors"), downloaded);
        await press("Import downloaded file…");
        const picker = await dialogWindow("^Import downloaded file$");
        xdotool("type", "--delay", "20", downloaded);
        await page.waitForTimeout(500);
        screenshot("import-model");
        pressMainButton(picker);
        await expect(shown.getByRole("region", { name: "Downloaded file" })).toContainText(downloaded);
        await press("Copy to the checkpoints folder");
        await expect(shown.getByText(/Copied from/)).toBeVisible();
      } else await press("Confirm download");
      await press("Use model porcelain xl");
      await expect(page.getByText("1024 × 1024 pixels")).toBeVisible();
      expect(readFileSync(path.join(app.models, "maker--porcelain", file)).equals(bytes)).toBe(true);
      const picked = await page.getByLabel("Model", { exact: true }).inputValue();
      // The page can't name a file to import, even if it pretends the picker did.
      const status = await page.evaluate((body) => fetch("/api/hub/import", { method: "POST", headers: { "x-azulejo-picked": "1" }, body: JSON.stringify(body) }).then((r) => r.status), { repo, file, revision: "a".repeat(40), path: "/etc/passwd" });
      expect(status).toBe(403);
      await app.end(page);

      hub.stop();
      page = await app.open();
      await expect(page.getByLabel("Model", { exact: true })).toHaveValue(picked);
      await expect(history(page)).toHaveCount(0);
      expect(opened()).toHaveLength(1);
      await app.end(page);
    } finally {
      hub.stop();
    }
  });
}

test("SDXL: the packaged worker runs inside the app, and says that there is no network", async ({ app }) => {
  const hub = await new FakeHub().start();
  try {
    hub.repos = [{ id: SDXL.repository, sha: "a".repeat(40), files: { [SDXL.file]: publishedSdxl(TENSORS.sdxl) } }];
    app.configure({ AZULEJO_HUB_URL: hub.url });
    const opened = app.recordBrowser();
    // What an earlier download could have left.
    const part = path.join(app.models, `.${SDXL.file}.${SDXL.sha256.slice(0, 12)}.part`);
    mkdirSync(app.models, { recursive: true });
    writeFileSync(part, Buffer.alloc(3_000_000), { mode: 0o600 });
    const page = await app.open();
    const shown = await openLibrary(page, "Hugging Face");
    await shown.getByRole("button", { name: SDXL.repository }).click();
    await shown.getByRole("button", { name: `Download to Local Models: ${SDXL.file}` }).click();
    await expect(shown.getByText("6.94 GB (6,938,078,334 bytes)")).toBeVisible();
    await expect(shown.getByText(/3\.0 MB, from an earlier download/)).toBeVisible(); // only the worker says this
    await page.screenshot({ path: path.join(process.env.AZULEJO_SMOKE_OUTPUT!, "sdxl-review.png") });
    await shown.getByRole("button", { name: "Confirm download" }).click();
    await expect(shown.getByText(/Hugging Face can't be reached.*Trying again/)).toBeVisible();
    await page.screenshot({ path: path.join(process.env.AZULEJO_SMOKE_OUTPUT!, "sdxl-offline.png") });
    await shown.getByRole("button", { name: `Pause ${SDXL.file}` }).click();
    await expect(shown.getByText(/^Paused/)).toBeVisible();
    expect(statSync(part).size).toBe(3_000_000);
    expect(app.processes().filter(({ command }) => command.includes("Download-SDXL-Local.py"))).toEqual([]);
    await shown.getByRole("button", { name: `Cancel ${SDXL.file}` }).click();
    await page.getByRole("button", { name: "Cancel download" }).click();
    await expect(shown.getByText("No downloads yet.")).toBeVisible();
    expect(readdirSync(app.models)).toEqual([]);
    expect(opened()).toEqual([]);
    await app.end(page);
  } finally {
    hub.stop();
  }
});

test("Hugging Face: without a working browser, the app says so and offers the address", async ({ app }) => {
  const hub = await new FakeHub().start();
  try {
    hub.repos = [{ id: "maker/vases", sha: "a".repeat(40), files: { "vase.gguf": 5000 } }];
    app.configure({ AZULEJO_HUB_URL: hub.url });
    app.programs = path.join(app.home, "no programs"); // so there is no browser
    const page = await app.open();
    const shown = await openLibrary(page, "Hugging Face");
    await shown.getByRole("searchbox", { name: "Search Hugging Face" }).fill("maker/vases");
    await page.keyboard.press("Enter");
    await shown.getByRole("link", { name: "Download in browser: vase.gguf" }).click();
    await expect(shown.getByText(/couldn’t be opened/)).toBeVisible();
    await shown.getByRole("button", { name: "Copy link" }).click();
    await expect(shown.getByText("Link copied.")).toBeVisible();
    await app.end(page);
  } finally {
    hub.stop();
  }
});

test("local LoRAs: the default folder, a picture, and a mix that survives a restart", async ({ app }) => {
  fakeCheckpoint(path.join(app.home, "Fooocus/models/base.safetensors"), TENSORS.sdxl);
  const lora = fakeLora(path.join(app.loras, "deep/er/blue.safetensors"), "blue");
  await sharp({ create: { width: 90, height: 60, channels: 3, background: "#1f3f9e" } }).png().toFile(lora.replace(/safetensors$/, "preview.png"));
  let page = await app.open();
  let shown = await openLibrary(page);
  await shown.getByRole("button", { name: "Add and use base" }).click();
  await page.getByRole("button", { name: "Manage LoRAs…" }).click();
  await expect.poll(() => shown.getByRole("list", { name: "Local LoRAs" }).locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(90);
  await shown.getByRole("button", { name: "Favorite blue" }).click();
  await shown.getByRole("button", { name: "Add LoRA blue" }).click();
  await shown.getByRole("slider", { name: "Strength of blue" }).fill("1.2");
  await shown.getByLabel("Save this mix as").fill("Wall");
  await page.keyboard.press("Enter");
  await expect(shown.getByRole("button", { name: "Load Wall" })).toBeVisible();
  await page.screenshot({ path: path.join(process.env.AZULEJO_SMOKE_OUTPUT!, "local-loras.png") });
  await app.end(page);
  expect(statSync(path.join(app.data, "models/lora-prefs.json")).mode & 0o777).toBe(0o600);

  page = await app.open();
  await page.getByRole("button", { name: "Manage LoRAs…" }).click();
  shown = library(page);
  await expect(shown.getByRole("button", { name: "Favorite blue" })).toHaveAttribute("aria-pressed", "true");
  await shown.getByRole("button", { name: "Load Wall" }).click();
  await shown.getByRole("button", { name: "Apply to image" }).click();
  await expect(shown).toHaveCount(0);
  await expect(page.getByRole("slider", { name: "Strength of blue" })).toHaveValue("1.2");
  expect(app.stored().rows).toBe(0);
  await app.end(page);
});

test("Women Studio: a portrait, everything filled in, and still there after a restart", async ({ app }) => {
  fakeCheckpoint(path.join(app.home, "Fooocus/models/base.safetensors"), TENSORS.sdxl);
  fakeLora(path.join(app.loras, "lucia_lora.safetensors"), "lucia");
  let page = await app.open();
  const shown = await openLibrary(page);
  await shown.getByRole("button", { name: "Add and use base" }).click();
  await page.keyboard.press("Escape");
  await expect(shown).toHaveCount(0);
  await page.getByRole("link", { name: "Women Studio" }).click();
  await page.getByRole("button", { name: "+ Add Another Woman" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "A LoRA on this computer" }).click();
  await dialog.getByRole("list", { name: "LoRAs to add" }).getByRole("button", { name: /Lucia/ }).click();
  await dialog.getByRole("checkbox", { name: /She is an adult/ }).check();
  await dialog.getByRole("button", { name: "Add her" }).click();
  await expect(page.getByRole("button", { name: "Select Lucia" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Favorite: Lucia" }).click();
  await page.screenshot({ path: path.join(process.env.AZULEJO_SMOKE_OUTPUT!, "women-studio.png") });
  await app.end(page);

  page = await app.open();
  await page.getByRole("link", { name: "Women Studio" }).click();
  await expect(page.getByRole("button", { name: "Favorite: Lucia" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Select Lucia" }).click();
  await page.getByRole("button", { name: "Generate Image", exact: true }).click();
  // The model has no weights: the packaged engine must really be asked, and nothing may be made up.
  await expect.poll(() => app.stored()).toEqual({ rows: 1, submissions: 1, images: 0 });
  await expect(page.getByRole("list", { name: "Photographs of Lucia" }).getByRole("listitem")).toHaveCount(1);
  await app.end(page);
});

test("Prompt Gallery: reads a photograph with the vision model of this computer, and takes its look over", async ({ app }) => {
  const [civitai, ollama] = await Promise.all([new FakeCivitai().start(), new FakeOllama().start()]);
  try {
    fakeCheckpoint(path.join(app.home, "Fooocus/models/base.safetensors"), TENSORS.sdxl);
    const file = readFileSync(fakeLora(path.join(app.loras, "carmen.safetensors"), "carmen"));
    const bytes = await sharp({ create: { width: 1200, height: 1600, channels: 3, background: "#b04050" } }).png().toBuffer();
    civitai.models = [{ id: 12, name: "carmen", description: "<p>A completely fictional character, portrayed as a woman from Spain and depicted as being 27 years old.</p>", versions: [{ id: 120, name: "V1", words: ["carmenword"], files: [{ id: 1200, bytes: file }], images: [{ id: 12000, bytes }] }] }];
    app.configure({ AZULEJO_CIVITAI_URL: civitai.url, CIVITAI_API_KEY: civitai.key, AZULEJO_VISION: ollama.url });
    const page = await app.open();
    const shown = await openLibrary(page);
    await shown.getByRole("button", { name: "Add and use base" }).click();
    await page.keyboard.press("Escape");
    await page.evaluate(() => fetch("/api/previews", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "import", creator: "maker" }) }));
    await page.getByRole("link", { name: "Women Studio" }).click();
    await expect(page.getByRole("button", { name: "Select Carmen" })).toBeVisible({ timeout: 20_000 });
    await page.getByRole("tab", { name: "Prompt Gallery" }).click();
    await page.getByRole("button", { name: "Start", exact: true }).click();
    const card = page.getByRole("list", { name: "Reference photographs" }).getByRole("listitem");
    await expect(card.getByText("Suggested from image")).toBeVisible({ timeout: 20_000 });
    // The package made it smaller by itself.
    expect(await sharp(Buffer.from(ollama.asked[0].images[0], "base64")).metadata()).toMatchObject({ format: "jpeg", width: 864, height: 1152 });
    await page.screenshot({ path: path.join(process.env.AZULEJO_SMOKE_OUTPUT!, "prompt-gallery.png") });
    await card.getByRole("button", { name: "Use This Look" }).click();
    await page.getByText("Advanced Settings").click();
    await expect(page.getByLabel("Prompt", { exact: true })).toHaveValue(/^carmenword, .*red satin dress/);
    await app.end(page);
  } finally {
    civitai.stop();
    ollama.stop();
  }
});

for (const [size, width, height] of [["normal", 1280, 860], ["small", 900, 620]] as const) {
  test(`local LoRA tools in a ${size} window: preferences of 0.4.5, sort, rename, copy, shortcuts and folder changes`, async ({ app }) => {
    const keyboard = size === "small";
    fakeCheckpoint(path.join(app.home, "Fooocus/models/base.safetensors"), TENSORS.sdxl);
    const blue = fakeLora(path.join(app.loras, "blue.safetensors"), "blue");
    const red = fakeLora(path.join(app.loras, "deep/red.safetensors"), "red");
    const hash = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");
    const use = (name: string, file: string, strength: number) => ({ sha256: hash(file), name, strength, modelId: null, versionId: null, versionName: null });
    const loras = [use("red", red, 1.35), use("blue", blue, 0.45)];
    const prefs = path.join(app.data, "models/lora-prefs.json");
    mkdirSync(path.dirname(prefs), { recursive: true });
    writeFileSync(prefs, JSON.stringify({ view: "list", favorites: [hash(blue)], mixes: [{ name: "Old wall", loras }] }));

    let page = await app.open();
    await page.setViewportSize({ width, height });
    let shown = await openLibrary(page);
    await shown.getByRole("button", { name: "Add and use base" }).click();
    await page.getByRole("button", { name: "Manage LoRAs…" }).click();
    const press = async (name: string) => {
      const button = shown.getByRole("button", { name, exact: true });
      await (keyboard ? button.press("Enter") : button.click());
    };
    await expect(shown.getByRole("button", { name: "Favorite blue" })).toHaveAttribute("aria-pressed", "true");
    await press("Load Old wall");
    await shown.getByLabel("Sort by").selectOption("Name Z–A");
    const names = shown.getByRole("list", { name: "Local LoRAs" }).getByRole("listitem").getByRole("button", { name: /^Remove LoRA/ });
    await expect(names).toHaveCount(2);
    await expect(names.first()).toHaveAccessibleName("Remove LoRA red");

    await press("Rename Old wall");
    await shown.getByLabel("New name").fill("New wall");
    await (keyboard ? page.keyboard.press("Enter") : shown.getByRole("button", { name: "Rename", exact: true }).click());
    await expect(shown.getByRole("button", { name: "Load New wall" })).toBeVisible();
    await press("Copy mix");
    await press("LoRA tags");
    await expect(shown.getByText("LoRA tags copied.")).toBeVisible();

    await page.keyboard.press("Control+k");
    await expect(shown.getByRole("searchbox", { name: "Search LoRAs" })).toBeFocused();
    await page.keyboard.press("F5");
    await page.keyboard.press("Control+s");
    await page.keyboard.type("Second");
    await page.keyboard.press("Control+s");
    await expect(shown.getByRole("button", { name: "Load Second" })).toBeVisible();

    const late = readFileSync(fakeLora(path.join(app.home, "late.safetensors"), "late"));
    writeFileSync(path.join(app.loras, "deep/late.safetensors.part"), late);
    await page.waitForTimeout(3500);
    await expect(shown.getByRole("button", { name: "Add LoRA late" })).toHaveCount(0);
    renameSync(path.join(app.loras, "deep/late.safetensors.part"), path.join(app.loras, "deep/late.safetensors"));
    await expect(shown.getByRole("button", { name: "Add LoRA late" })).toBeVisible();
    await expect(shown.getByRole("button", { name: "Apply to image" })).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: path.join(process.env.AZULEJO_SMOKE_OUTPUT!, `lora-tools-${size}.png`) });
    expect(await shown.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await app.end(page);

    page = await app.open();
    await page.setViewportSize({ width, height });
    await page.getByRole("button", { name: "Manage LoRAs…" }).click();
    shown = library(page);
    await expect(shown.getByLabel("Sort by")).toHaveValue("name-desc");
    await press("Load New wall");
    await press("Apply to image");
    await expect(shown).toHaveCount(0);
    const saved = JSON.parse(readFileSync(prefs, "utf8")) as { mixes: { id: string; name: string; loras: unknown[] }[] };
    expect(saved.mixes).toEqual([{ id: expect.any(String), name: "New wall", loras }, { id: expect.any(String), name: "Second", loras }]);
    expect(app.stored().rows).toBe(0);
    await prompt(page).fill("a wall");
    const request = page.waitForRequest((each) => each.method() === "POST" && each.url().endsWith("/api/jobs"));
    await generate(page).click(); // the checkpoint has no weights, so the engine refuses it
    expect(((await request).postDataJSON() as { settings: { loras: unknown[] } }).settings.loras).toMatchObject(loras);
    await expect(history(page)).toHaveAttribute("data-status", "failed");
    expect(existsSync(path.join(app.data, "models/downloads.json"))).toBe(false);
    await app.end(page);
  });
}

test("Civitai images: they appear on the LoRA, and their folder and pages open", async ({ app }) => {
  const civitai = await new FakeCivitai().start();
  try {
    const lora = fakeLora(path.join(app.loras, "harbor.safetensors"), "harbor");
    const bytes = await sharp({ create: { width: 90, height: 120, channels: 3, background: "#0a5aa0" } }).png().toBuffer();
    civitai.models = [{ id: 11, name: "Blue Harbor", versions: [{ id: 111, name: "V1", files: [{ id: 1111, bytes: readFileSync(lora) }], images: [{ id: 5, bytes }] }] }];
    app.configure({ AZULEJO_CIVITAI_URL: civitai.url });
    const opened = app.recordBrowser();
    const page = await app.open();
    const shown = await openLibrary(page, "Local LoRAs");
    await shown.getByRole("button", { name: "Import Civitai images" }).click();
    await shown.getByLabel("Your Civitai name").fill("maker");
    await shown.getByRole("button", { name: "Start importing" }).click();
    await expect(shown.getByText(/1 model by maker, 1 of 1 picture here/)).toBeVisible();
    await shown.getByRole("button", { name: "View gallery of harbor" }).click();
    const gallery = page.getByRole("dialog", { name: "Blue Harbor", exact: true });
    await expectLoaded(shown.getByRole("list", { name: "Local LoRAs" }).locator("img"));
    await expectLoaded(gallery.locator("[data-stage] img"));
    await gallery.getByRole("button", { name: "Open image folder" }).click();
    await expect.poll(() => opened().map((each) => decodeURI(each).replace("file://", "").replace(/\/$/, ""))).toContain(path.join(app.loras, "Previews/blue-harbor"));
    await gallery.getByRole("link", { name: "Open Civitai page" }).click();
    await expect.poll(opened).toContain("https://civitai.com/models/11");
    await gallery.getByRole("link", { name: "Its page" }).click();
    await expect.poll(opened).toContain("https://civitai.com/images/5");
    await gallery.getByRole("button", { name: "Close", exact: true }).click();
    await shown.getByRole("button", { name: "Open image folder" }).click();
    await expect.poll(() => opened().map((each) => decodeURI(each).replace("file://", "").replace(/\/$/, ""))).toContain(path.join(app.loras, "Previews"));
    await app.end(page);
  } finally {
    civitai.stop();
  }
});

for (const how of ["mouse", "keyboard"] as const) {
  test(`Civitai: the approval button explains itself, and works by ${how} once a key is saved`, async ({ app }) => {
    const civitai = await new FakeCivitai().start();
    try {
      const count = 10;
      civitai.models = Array.from({ length: count }, (_, at) => ({ id: 20 + at, name: `lora ${at}`, versions: [{ id: 200 + at, name: "V1", files: [{ id: 2000 + at, bytes: readFileSync(fakeLora(path.join(app.home, "source", `${at}.safetensors`), `n${at}`)) }] }] }));
      fakeCheckpoint(path.join(app.home, "Fooocus/models/base.safetensors"), TENSORS.sdxl);
      fakeLora(path.join(app.home, "Fooocus/models/loras/lora_3.safetensors"), "something else");
      mkdirSync(path.join(app.home, "Downloads"));
      writeFileSync(path.join(app.home, "Downloads/maker-civitai-loras.json"), JSON.stringify({ creator: "maker", models: [{ modelId: 20, name: "x" }] }));
      app.configure({ AZULEJO_CIVITAI_URL: civitai.url });
      const opened = app.recordBrowser();
      const page = await app.open();
      let shown = await openLibrary(page);
      await shown.getByRole("button", { name: "Add and use base" }).click();
      shown = await openLibrary(page, "My Civitai LoRAs");
      await shown.getByRole("button", { name: `Install ${count} missing LoRAs`, exact: false }).click();
      const button = shown.getByRole("button", { name: `Approve and install ${count} LoRAs`, exact: false });
      await expect(button).toBeInViewport({ ratio: 1 });
      await expect(shown.getByText(/Civitai needs your API key first/)).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: path.join(process.env.AZULEJO_SMOKE_OUTPUT!, `needs-key-${how}.png`) });

      // Without a key, the button asks for it. Only a key that Civitai accepts is kept.
      const press = async () => (how === "keyboard" ? button.press("Enter") : button.click());
      await press();
      const dialog = page.getByRole("dialog", { name: "Civitai API key" });
      const input = dialog.getByLabel("API key", { exact: true });
      await input.fill("not-the-right-key");
      // The link opens in the default browser, and leaves the dialog as it is.
      const link = dialog.getByRole("link", { name: "Create a key in your Civitai account" });
      if (how === "keyboard") {
        await page.keyboard.press("Tab");
        await expect(link).toBeFocused();
        await page.keyboard.press("Enter");
      } else await link.click();
      await expect.poll(opened).toEqual(["https://civitai.com/user/account/security"]);
      await expect(dialog).toBeVisible();
      await expect(input).toHaveValue("not-the-right-key");
      await dialog.getByRole("button", { name: "Save and validate" }).click();
      await expect(dialog.getByRole("alert")).toContainText("didn't accept this key");
      const kept = path.join(path.dirname(app.settings), "civitai-key");
      expect(readFileSync(app.settings, "utf8")).not.toContain("not-the-right-key");
      expect(existsSync(kept)).toBe(false);
      await input.fill(civitai.key);
      await page.screenshot({ path: path.join(process.env.AZULEJO_SMOKE_OUTPUT!, `key-${how}.png`) });
      await page.keyboard.press("Enter");
      await expect(dialog).toHaveCount(0);
      await expect(shown.getByRole("heading", { name: "Review what will be installed" })).toBeVisible();
      await expect(shown.getByText(KEYRING ? /encrypted with your desktop/ : /in the settings file/)).toBeVisible();
      expect(readFileSync(app.settings, "utf8").includes(civitai.key)).toBe(!KEYRING);
      expect(statSync(app.settings).mode & 0o777).toBe(0o600);
      expect(existsSync(kept)).toBe(KEYRING);
      if (KEYRING) {
        expect(readFileSync(kept).includes(civitai.key)).toBe(false);
        expect(statSync(kept).mode & 0o777).toBe(0o600);
      }
      expect(await page.content()).not.toContain(civitai.key);
      await expect(button).toBeEnabled();
      await page.screenshot({ path: path.join(process.env.AZULEJO_SMOKE_OUTPUT!, `approve-ready-${how}.png`) });
      expect(civitai.downloads).toBe(0);
      if (how === "keyboard") {
        await shown.getByRole("button", { name: "Back" }).focus();
        await page.keyboard.press("Tab");
        await expect(button).toBeFocused();
        await page.keyboard.press("Enter");
      } else {
        const { x, y, width, height } = (await button.boundingBox())!;
        if (DIALOGS) {
          // The system's own pointer, through the window manager.
          const at = await page.evaluate(() => ({ left: window.screenX + (window.outerWidth - window.innerWidth) / 2, top: window.screenY + window.outerHeight - window.innerHeight }));
          xdotool("mousemove", String(Math.round(at.left + x + width / 2)), String(Math.round(at.top + y + height / 2)), "click", "--repeat", "2", "--delay", "60", "1");
        } else await page.mouse.dblclick(x + width / 2, y + height / 2);
      }
      await expect(shown.getByText(`${count} of ${count} ready`)).toBeVisible();
      expect(civitai.downloads).toBe(count);
      const queue = JSON.parse(readFileSync(path.join(app.data, "models/downloads.json"), "utf8")) as { batch: string }[];
      expect(queue).toHaveLength(count);
      expect(new Set(queue.map(({ batch }) => batch)).size).toBe(1);
      await app.end(page);

      // It survives a restart, and can be removed.
      const again = await app.open();
      shown = await openLibrary(again, "My Civitai LoRAs");
      await expect(shown.getByText("Your Civitai API key is saved.")).toBeVisible();
      await shown.getByRole("button", { name: "Change API key" }).click();
      await again.getByRole("button", { name: "Remove saved key" }).click();
      await expect(shown.getByText("Your Civitai API key is saved.")).toHaveCount(0);
      expect(existsSync(kept)).toBe(false);
      expect(readFileSync(app.settings, "utf8")).not.toContain(civitai.key);
      expect(civitai.downloads).toBe(count);
      await app.end(again);
      for (const text of [readFileSync(app.logFile, "utf8"), app.output, readFileSync(path.join(app.data, "models/downloads.json"), "utf8")]) expect(text).not.toContain(civitai.key);
    } finally {
      civitai.stop();
    }
  });
}

test.describe("real local images", () => {
  test.skip(!MODEL, "needs --model <checkpoint>.safetensors");
  test.setTimeout(240_000);

  test("makes a real image offline and reopens it from history", async ({ app }) => {
    register(app, MODEL!, "sdxl");
    const before = statSync(MODEL!);
    let page = await app.open();
    await prompt(page).fill(PROMPT);
    await page.getByText("More settings").click();
    await page.getByLabel("Seed").fill("42");
    await generate(page).click();
    await expect(page.getByRole("status")).toContainText(/Step \d+ of 20/, { timeout: 60_000 });
    await expect(page.getByRole("progressbar", { name: "Image progress" })).toBeVisible();
    await expect(history(page)).toHaveAttribute("data-status", "completed", { timeout: 120_000 });
    await expectLoaded(picture(preview(page)));
    await app.end(page);
    expect(engines(app)).toEqual([]);

    page = await app.open();
    await expect(history(page)).toHaveCount(1);
    await expectLoaded(picture(preview(page)));
    const details = await preview(page).innerText();
    expect(details).toContain("seed 42");
    const [name] = readdirSync(path.join(app.data, "images"));
    const file = path.join(app.data, "images", name);
    expect(inspectImage(readFileSync(file))).toMatchObject({ mime: "image/png", width: 1024, height: 1024 });
    const { size, mtimeMs } = statSync(MODEL!);
    expect([size, mtimeMs]).toEqual([before.size, before.mtimeMs]);
    copyFileSync(file, path.join(process.env.AZULEJO_SMOKE_OUTPUT!, "local-vase.png"));
    await page.screenshot({ path: path.join(process.env.AZULEJO_SMOKE_OUTPUT!, "local-window.png"), fullPage: true });
    writeFileSync(path.join(process.env.AZULEJO_SMOKE_OUTPUT!, "local-details.txt"), details);

    // Reuse copies everything and starts nothing.
    await preview(page).getByRole("button", { name: "Reuse settings" }).click();
    await page.getByText("More settings").click();
    await expect(page.getByLabel("Seed")).toHaveValue("42");
    expect(app.stored()).toEqual({ rows: 1, submissions: 1, images: 1 });
    await app.end(page);
  });

  test("can be canceled, queues the next one, and is honest about an interrupted one", async ({ app }) => {
    register(app, MODEL!, "sdxl");
    let page = await app.open();
    await prompt(page).fill("first");
    await generate(page).click();
    await expect(page.getByRole("status")).toContainText(/Step \d+/, { timeout: 60_000 });
    await prompt(page).fill("second");
    await generate(page).click();
    await expect(history(page).filter({ hasText: "second" })).toHaveAttribute("data-status", "queued");
    expect(engines(app)).toHaveLength(1);
    await history(page).filter({ hasText: "first" }).getByRole("button").click();
    await preview(page).getByRole("button", { name: "Cancel" }).click();
    await expect(history(page).filter({ hasText: "first" })).toHaveAttribute("data-status", "cancelled");
    await expect(history(page).filter({ hasText: "second" })).toHaveAttribute("data-status", "processing");
    await expect.poll(() => engines(app).length).toBe(1);

    await app.end("SIGKILL"); // even a crash must not leave the engine running
    await expect.poll(() => app.processes().length).toBe(0);
    page = await app.open();
    await expect(history(page).filter({ hasText: "second" })).toHaveAttribute("data-status", "failed");
    await expect(preview(page).getByText(/closed before this image was finished/).first()).toBeVisible();
    await expect(preview(page).getByRole("button", { name: "Generate again" })).toBeVisible();
    expect(engines(app)).toEqual([]);
    expect(readdirSync(path.join(app.data, "models")).filter((name) => !name.endsWith(".json"))).toEqual([]); // no half-made image either
    expect(app.stored()).toEqual({ rows: 2, submissions: 2, images: 0 });
    await app.end(page);
  });

  test("the same seed with and without a real LoRA, then another checkpoint", async ({ app }) => {
    test.skip(!LORA, "needs --lora <adapter>.safetensors");
    const output = process.env.AZULEJO_SMOKE_OUTPUT!;
    register(app, MODEL!, "sdxl");
    let page = await app.open();
    let shown = await openLibrary(page);
    for (const folder of [LORA!, ...(SECOND ? [SECOND] : [])].map((file) => path.dirname(file))) {
      await shown.getByLabel("Or type a folder’s path").fill(folder);
      await shown.getByRole("button", { name: "Add folder" }).click();
      await expect(shown.getByRole("button", { name: `Stop scanning ${folder}` })).toBeVisible();
    }
    const name = path.basename(LORA!, ".safetensors");
    const add = shown.getByRole("button", { name: `Add LoRA ${name}`, exact: true });
    await shown.getByRole("tab", { name: "Local LoRAs" }).click();
    await expect(add).toBeVisible({ timeout: 60_000 });
    await page.keyboard.press("Escape");
    await prompt(page).fill("Studio portrait photo of a woman, soft window light, plain gray background");
    await page.getByText("More settings").click();
    await page.getByLabel("Seed").fill("42");

    const make = async (count: number, title: string) => {
      await generate(page).click();
      await expect(history(page)).toHaveCount(count);
      await expect(history(page).first()).toHaveAttribute("data-status", "completed", { timeout: 120_000 });
      await preview(page).getByText("Files used").click();
      const details = await preview(page).innerText();
      const id = (await picture(preview(page)).getAttribute("src"))!.split("/")[3];
      const file = path.join(app.data, "images", `${id}.png`);
      copyFileSync(file, path.join(output, `${title}.png`));
      writeFileSync(path.join(output, `${title}.txt`), details);
      return { details, pixels: await sharp(file).removeAlpha().raw().toBuffer() };
    };
    const difference = (a: Buffer, b: Buffer) => a.reduce((sum, value, at) => sum + Math.abs(value - b[at]), 0) / a.length;
    const plain = await make(1, "without-lora");
    shown = await openLibrary(page, "Local LoRAs");
    await add.click();
    await shown.getByRole("button", { name: "Apply to image" }).click();
    await expect(shown).toHaveCount(0);
    const adapted = await make(2, "with-lora");
    expect(adapted.details).toMatch(new RegExp(`LoRA 1: ${name} at 0\\.80.*[1-9]\\d* weights applied`));
    expect(difference(plain.pixels, adapted.pixels)).toBeGreaterThan(3);
    await page.getByLabel(`Enable ${name}`).uncheck();
    const again = await make(3, "without-lora-again");
    const noise = difference(plain.pixels, again.pixels);
    writeFileSync(path.join(output, "difference.json"), JSON.stringify({ lora: difference(plain.pixels, adapted.pixels), repeat: noise }));
    expect(noise).toBeLessThan(difference(plain.pixels, adapted.pixels) / 3);

    if (SECOND) {
      const other = path.basename(SECOND, ".safetensors");
      shown = await openLibrary(page);
      await shown.getByRole("button", { name: `Add and use ${other}`, exact: true }).click();
      const switched = await make(4, "second-checkpoint");
      expect(switched.details).toContain(`Model: ${SECOND}`);
      expect(difference(plain.pixels, switched.pixels)).toBeGreaterThan(3);
    }
    await app.end(page);

    page = await app.open(); // there is no network at all in this test
    await history(page).filter({ hasText: "Studio portrait" }).nth(SECOND ? 2 : 1).getByRole("button").click();
    await expect(preview(page).getByText(`LoRAs: ${name} at 0.80`)).toBeVisible();
    await expectLoaded(picture(preview(page)));
    await preview(page).getByRole("button", { name: "Reuse settings" }).click();
    await expect(page.getByLabel(`Strength of ${name}`)).toHaveValue("0.8");
    await app.end(page);
  });

  test("works on the processor alone", async ({ app }) => {
    register(app, MODEL!, "sdxl", "CPU");
    const page = await app.open();
    await prompt(page).fill(PROMPT);
    await page.getByText("More settings").click();
    await page.getByLabel("Steps").fill("2"); // proves the path; too few for a good picture
    await generate(page).click();
    await expect(history(page)).toHaveAttribute("data-status", "completed", { timeout: 220_000 });
    await expectLoaded(picture(preview(page)));
    await expect(preview(page).getByText(/seed .*, on .*(CPU|Core)/)).toBeVisible();
    await app.end(page);
  });
});
