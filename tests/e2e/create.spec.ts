import type { Page } from "@playwright/test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { fakeCheckpoint, TENSORS } from "../support/fakeCheckpoint";
import { fakeEngine } from "../support/fakeEngine";
import { FAKE_PNG, FAKE_WAV } from "../support/fakeMuapi";
import { expect, expectLoaded, generate, history, picture, preview, StudioServer, test } from "./studio";

// The sections that came from Open Generative AI. The cloud is always the local stand-in, so nothing is charged.

const section = (page: Page, name: string) => page.getByRole("navigation", { name: "Sections" }).getByRole("link", { name });
const submit = (page: Page) => page.getByRole("form").getByRole("button", { name: /^Generate/ });
const prompt = (page: Page) => page.getByRole("textbox", { name: /^Prompt( \(optional\))?$/ });
const model = (page: Page) => page.getByRole("form").getByRole("combobox", { name: /^Model \(\d+\)/ });
const recent = (page: Page, name: string) => page.getByRole("region", { name }).getByRole("listitem");
const shot = async (page: Page, name: string) => void (process.env.AZULEJO_SHOTS && (await page.screenshot({ path: path.join(process.env.AZULEJO_SHOTS, `${name}.png`), fullPage: true })));

test("every section has an address, and the back button works", async ({ page, studio }) => {
  await page.goto(studio.url);
  await expect(page.getByRole("heading", { name: "Image Generation" })).toBeVisible();
  for (const name of ["Dashboard", "Image Editing", "Video Generation", "Audio Generation", "Generation Queue", "History"]) {
    await section(page, name).click();
    await expect(section(page, name)).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  }
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Generation Queue" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Generation Queue" })).toBeVisible();
});

test("without a key, cloud sections explain themselves and can't start anything", async ({ page, studio }) => {
  await page.goto(`${studio.url}/#/video`);
  await expect(submit(page)).toBeDisabled();
  await expect(page.getByText(/To use MuAPI Cloud, add MUAPI_API_KEY/)).toBeVisible();
});

test("a video from a picture: one upload, one request, and it survives a restart", async ({ page, live: { studio, muapi } }) => {
  muapi.plan.files = ["/files/out.mp4"];
  muapi.plan.check = ["processing", "completed"];
  await page.goto(`${studio.url}/#/video`);
  await page.getByLabel("What to make").selectOption({ label: "Image to video" });
  await page.getByLabel("Find a model").fill("kling");
  await expect(model(page)).toHaveValue("");
  const first = await model(page).locator("optgroup option").first().getAttribute("value");
  await model(page).selectOption(first!);
  await prompt(page).fill("waves on tiles");
  await submit(page).click();
  await expect(page.getByRole("alert").filter({ hasText: "Choose a file" })).toBeVisible();
  expect(muapi.seen.submissions).toHaveLength(0);

  await page.locator("input[type=file]").first().setInputFiles({ name: "holiday in Lisbon.png", mimeType: "image/png", buffer: FAKE_PNG });
  await expectLoaded(page.getByRole("form").getByRole("img").first());
  expect(muapi.seen.uploads).toHaveLength(0); // it is still only on this computer
  await submit(page).dblclick();
  await expect.poll(() => muapi.seen.submissions.length).toBe(1);
  await studio.stop();
  await studio.launch();
  await page.reload();
  await expect(recent(page, "Recent videos")).toHaveAttribute("data-status", "completed", { timeout: 20_000 });
  await expect(preview(page).locator("video")).toHaveAttribute("src", /\/api\/jobs\/.+\/image/);
  expect(muapi.seen.submissions).toHaveLength(1);
  expect(muapi.seen.uploads).toMatchObject([{ name: "input.png" }]); // never the file's own name
  expect(studio.stored()).toMatchObject({ rows: 1, submissions: 1, images: 1 });
  await shot(page, "video");

  // Videos can be skipped through, which needs parts of the file.
  const src = (await preview(page).locator("video").getAttribute("src"))!;
  const part = await fetch(`${studio.url}${src}`, { headers: { Range: "bytes=4-7" } });
  expect([part.status, part.headers.get("content-range")?.split("/")[0], await part.text()]).toEqual([206, "bytes 4-7", "ftyp"]);
  await section(page, "Image Generation").click();
  await expect(history(page)).toHaveCount(0); // each section shows its own
});

test("sound, several pictures from one request, and a batch", async ({ page, live: { studio, muapi } }) => {
  muapi.plan.files = ["/files/song.wav"];
  await page.goto(`${studio.url}/#/audio`);
  await page.getByLabel("Find a model").fill("suno create");
  await model(page).selectOption("audio/suno-create-music");
  await page.getByRole("form").getByRole("textbox").first().fill("a slow fado");
  for (const needed of await page.getByLabel(/\(needed\)/).all()) await needed.fill("fado");
  await submit(page).click();
  await expect(preview(page).locator("audio")).toBeVisible({ timeout: 20_000 });
  const src = (await preview(page).locator("audio").getAttribute("src"))!;
  expect(Buffer.from(await (await fetch(`${studio.url}${src}`)).arrayBuffer())).toEqual(FAKE_WAV);

  muapi.plan.files = ["/files/1.png", "/files/2.png"];
  await section(page, "Image Generation").click();
  await page.getByRole("button", { name: "All cloud models" }).click();
  await prompt(page).fill("two tiles");
  await page.getByLabel("How many").selectOption("2");
  await page.getByRole("button", { name: "Generate 2 (uses credits for each)" }).click();
  await expect(history(page)).toHaveCount(2);
  for (const at of [0, 1]) await expect(history(page).nth(at)).toHaveAttribute("data-status", "completed", { timeout: 20_000 });
  expect(muapi.seen.submissions).toHaveLength(3);
  expect(studio.stored()).toMatchObject({ rows: 3, images: 5 });
  await shot(page, "several");
});

test("prompt help and presets", async ({ page, live: { studio, muapi } }) => {
  await page.goto(studio.url);
  await prompt(page).fill("a harbor");
  await page.getByText("Improve the prompt").click();
  await page.getByRole("group", { name: "Light" }).getByRole("button").first().click();
  await expect(prompt(page)).toHaveValue(/^a harbor, .+/);
  const improved = await prompt(page).inputValue();
  await page.getByText(/^Presets/).click();
  await page.getByLabel("Save these settings as").fill("Harbor");
  await page.getByRole("button", { name: "Save preset" }).click();
  await expect(page.getByText("Presets (1)")).toBeVisible();
  await prompt(page).fill("something else");
  await page.reload();
  await page.getByText("Presets (1)").click();
  await page.getByLabel("Saved preset").selectOption("Harbor");
  await page.getByRole("button", { name: "Use", exact: true }).click();
  await expect(prompt(page)).toHaveValue(improved);
  expect(muapi.seen.submissions).toHaveLength(0);
});

test.describe("on this computer", () => {
  let root: string;
  let studio: StudioServer;
  test.beforeEach(async () => {
    root = mkdtempSync(path.join(tmpdir(), "azulejo edit "));
    fakeCheckpoint(path.join(root, "home/Fooocus/models/blue xl.safetensors"), TENSORS.sdxl);
    studio = await StudioServer.start({ HOME: path.join(root, "home"), AZULEJO_ENGINE_DIR: fakeEngine(path.join(root, "engine")), AZULEJO_LORA_FOLDER: path.join(root, "loras"), AZULEJO_MODEL_FOLDER: path.join(root, "models"), CIVITAI_API_KEY: "", HF_TOKEN: "" });
  });
  test.afterEach(async () => {
    await studio.dispose();
    rmSync(root, { recursive: true, force: true });
  });
  const calls = () => readFileSync(path.join(root, "engine/calls"), "utf8").trim().split("\n");
  const inputs = () => /\|-i\|([^|]+)\|/.exec(calls().at(-1)!)?.[1];

  test("changes, repairs and extends a picture, and queues a batch", async ({ page }) => {
    await page.goto(`${studio.url}/#/dashboard`);
    await expect(page.getByText("Not set up")).toBeVisible();
    await section(page, "Local Models").click();
    const library = page.getByRole("dialog", { name: "Model Library" });
    await library.getByRole("button", { name: "Add and use blue xl" }).click();
    await section(page, "Image Editing").click();
    const file = await sharp({ create: { width: 900, height: 600, channels: 3, background: "#1f3f9e" } }).png().toBuffer();
    await prompt(page).fill("a red harbor");
    await submit(page).click();
    await expect(page.getByRole("alert").filter({ hasText: "Choose a picture first" })).toBeVisible();
    await page.locator("input[type=file]").setInputFiles({ name: "x.png", mimeType: "image/png", buffer: file });
    await expect(page.getByText("Choose another picture")).toBeVisible();
    await submit(page).click();
    await expect(history(page)).toHaveAttribute("data-status", "completed");
    await expectLoaded(picture(preview(page)));
    expect(calls().at(-1)).toMatch(/\|--strength\|0\.6\|/);
    expect(calls().at(-1)).not.toContain("--mask");
    expect(await sharp(inputs()!).metadata()).toMatchObject({ width: 1024, height: 1024 });

    // A part
    await page.getByText("Change a part", { exact: true }).click();
    await submit(page).click();
    await expect(page.getByRole("alert").filter({ hasText: "Paint over" })).toBeVisible();
    const canvas = page.getByRole("img", { name: "Paint over the part to change" });
    await canvas.scrollIntoViewIfNeeded();
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.25, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2, { steps: 4 });
    await page.mouse.up();
    await shot(page, "editing");
    await submit(page).click();
    await expect(history(page)).toHaveCount(2);
    await expect(history(page).first()).toHaveAttribute("data-status", "completed");
    const maskAt = async (x: number, y: number) => {
      const mask = /\|--mask\|([^|]+)\|/.exec(calls().at(-1)!)![1];
      const { data, info } = await sharp(mask).removeAlpha().greyscale().raw().toBuffer({ resolveWithObject: true });
      return data[(Math.floor(y * info.height) * info.width + Math.floor(x * info.width)) * info.channels];
    };
    expect([await maskAt(0.27, 0.5), await maskAt(0.8, 0.5)]).toEqual([255, 0]);

    // Extended: the picture stays in the middle, and what is around it is new.
    await page.getByText("Extend it", { exact: true }).click();
    await page.getByLabel("How many").selectOption("2");
    await submit(page).click();
    await expect(history(page)).toHaveCount(4);
    await section(page, "Generation Queue").click();
    await expect(page.getByText("Nothing is waiting or being made.")).toBeVisible();
    expect([await maskAt(0.5, 0.5), await maskAt(0.02, 0.02)]).toEqual([0, 255]);

    // From the history back to the editor
    await section(page, "History").click();
    await page.getByRole("region", { name: "History" }).getByRole("listitem").first().getByRole("button").click();
    await preview(page).getByRole("button", { name: "Reuse settings" }).click();
    await expect(prompt(page)).toHaveValue("a red harbor");
    expect(studio.stored()).toMatchObject({ rows: 4, images: 4 });
    await section(page, "Dashboard").click();
    await expect(page.getByRole("heading", { name: "Latest" })).toBeVisible();
    await shot(page, "dashboard");
  });
});

for (const place of ["dashboard", "video", "audio", "editing", "queue", "history"]) {
  test(`${place} fits a phone`, async ({ page, live: { studio } }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${studio.url}/#/${place}`);
    await expect(page.getByRole("heading", { level: 2 }).filter({ visible: true }).first()).toBeVisible();
    await expect(page.getByText("Reading the list of cloud models")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    await shot(page, `phone-${place}`);
  });
}

test("the image form makes generate reachable", async ({ page, studio }) => {
  await page.goto(studio.url);
  await expect(generate(page)).toBeInViewport({ ratio: 1 });
});
