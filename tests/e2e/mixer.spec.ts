import type { Page } from "@playwright/test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import type { JobList } from "../../src/lib/jobs";
import { fakeCheckpoint, TENSORS } from "../support/fakeCheckpoint";
import { fakeEngine } from "../support/fakeEngine";
import { fakeLora } from "../support/fakeLora";
import { FakeCivitai } from "../support/fakeRemote";
import { expect, expectLoaded, StudioServer, test } from "./studio";

// The LoRA Mixer: from two photographs to one picture, with stand-ins for the engine and Civitai.

let root: string;
let studio: StudioServer;
let civitai: FakeCivitai;
const at = (...parts: string[]) => path.join(root, ...parts);
const calls = () => (existsSync(at("engine/calls")) ? readFileSync(at("engine/calls"), "utf8").trim().split("\n") : []);
const post = (url: string, body: object, method = "POST") => fetch(`${studio.url}${url}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((response) => response.json());
const jobs = async () => ((await (await fetch(`${studio.url}/api/jobs`)).json()) as JobList).jobs;

test.setTimeout(40_000);
test.use({ actionTimeout: 6000 });
test.beforeEach(async () => {
  root = mkdtempSync(path.join(tmpdir(), "azulejo mixer "));
  for (const folder of ["loras", "training"]) mkdirSync(at(folder));
  fakeCheckpoint(at("models/RealVisXL.safetensors"), TENSORS.sdxl);
  const file = (name: string) => readFileSync(fakeLora(at("loras", `${name}.safetensors`), name));
  const picture = (id: number, red: number) => sharp({ create: { width: 90, height: 120, channels: 3, background: { r: red, g: 120, b: 150 } } }).png().toBuffer().then((bytes) => ({ id, bytes }));
  civitai = await new FakeCivitai().start();
  const person = async (id: number, name: string, words: string[]) => ({ id, name, description: "<p>A completely fictional character, portrayed as a woman from Spain and depicted as being 27 years old.</p>", versions: [{ id: id * 10, name: "V1", words, files: [{ id: id * 100, bytes: file(name) }], images: [await picture(id * 1000, id * 12)] }] });
  civitai.models = [await person(11, "alina", ["alinaword"]), await person(12, "carmen", ["carmenword"]), await person(13, "zoya", ["zoyaword"])];
  civitai.models.push({ id: 20, name: "Film Photography Style", description: "<p>The look of analog film.</p>", versions: [{ id: 200, name: "V1", words: ["film style"], files: [{ id: 2000, bytes: file("film_photography_style") }], images: [await picture(20000, 90)] }] });
  studio = await StudioServer.start({ HOME: root, AZULEJO_ENGINE_DIR: fakeEngine(at("engine")), AZULEJO_LORA_FOLDER: at("loras"), AZULEJO_MODEL_FOLDER: at("models"), AZULEJO_TRAINING_FOLDER: at("training"), AZULEJO_CIVITAI_URL: civitai.url, CIVITAI_API_KEY: civitai.key, HF_TOKEN: "" });
  await post("/api/local/scan", {});
  await expect.poll(async () => ((await (await fetch(`${studio.url}/api/local`)).json()) as { loras: unknown[] }).loras.length).toBe(4);
  const { found } = (await (await fetch(`${studio.url}/api/local`)).json()) as { found: { id: number; name: string }[] };
  await post("/api/local/scan", { id: found.find(({ name }) => name === "RealVisXL")!.id }, "PUT");
  await post("/api/previews", { action: "import", creator: "maker" });
  await expect.poll(async () => ((await (await fetch(`${studio.url}/api/women`)).json()) as { women: unknown[] }).women.length).toBe(3);
});
test.afterEach(async () => {
  await studio.dispose();
  civitai.stop();
  rmSync(root, { recursive: true, force: true });
});

const library = (page: Page) => page.getByRole("region", { name: "LoRA library" });
const seat = (page: Page, n: number) => page.getByRole("group", { name: `Character ${n}`, exact: true });
const output = (page: Page) => page.getByRole("region", { name: "Generated image" });
const saved = (page: Page, name: string) => page.getByRole("list", { name: "My Combinations" }).getByRole("listitem", { name, exact: true });
const promptOf = (page: Page) => page.getByLabel("Prompt", { exact: true });
const generate = (page: Page) => page.getByRole("button", { name: "Generate Image", exact: true });
const select = (page: Page, name: string) => library(page).getByRole("button", { name: `Select ${name}`, exact: true }).click();
const done = (page: Page) => expectLoaded(output(page).getByRole("button", { name: "Open full screen" }).getByRole("img"));
const open = async (page: Page) => {
  await page.goto(`${studio.url}/lora-mixer`);
  await expect(library(page).getByRole("listitem")).toHaveCount(3);
};
const noSideways = (page: Page) => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

test("two photographs, a scene and one button make a picture of both", async ({ page }) => {
  await open(page);
  await expect(page).toHaveTitle(/LoRA Mixer/);
  await expect(page.getByRole("link", { name: "LoRA Mixer" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("navigation", { name: "Sections" }).getByRole("list").first().getByRole("link")).toHaveText(["Dashboard", "Women Studio", "LoRA Mixer", "Image Generation", "Image Editing", "Video Generation", "Audio Generation"]);
  await expect(generate(page)).toBeDisabled();
  await select(page, "Alina");
  await select(page, "Carmen");
  await expect(seat(page, 1)).toContainText("Alina");
  await expect(seat(page, 2)).toContainText("on the right");
  await page.getByRole("button", { name: "Choose a scene" }).click();
  const scenes = page.getByRole("list", { name: "Scenes" });
  await expect(scenes.locator("img")).toHaveCount(16);
  for (const image of await scenes.locator("img").all()) { await image.scrollIntoViewIfNeeded(); await expectLoaded(image); }
  await scenes.getByRole("button", { name: "Plaza de España" }).click();
  await expect(promptOf(page)).toHaveValue(/two distinct adult women.*Plaza de España.*Alina is on the left wearing an elegant blue dress.*Carmen is on the right wearing a white summer dress/);
  expect(calls()).toHaveLength(0); // nothing starts by itself
  await generate(page).dblclick();
  await done(page);
  expect(calls()).toHaveLength(6);
  expect(calls()[0]).not.toContain("<lora:");
  expect(calls()[1]).toMatch(/alinaword.*blue dress/);
  expect(calls()[1]).not.toMatch(/carmen/);
  expect(await jobs()).toHaveLength(1);
  await expect(page).toHaveURL(`${studio.url}/lora-mixer`);

  // Another one, then the same in Fast Mode.
  await output(page).getByRole("button", { name: "Generate Again" }).click();
  await expect.poll(async () => (await jobs()).filter(({ status }) => status === "completed").length).toBe(2);
  await page.getByRole("button", { name: "Fast", exact: true }).click();
  await expect(page.getByText(/faces, hair and clothes can mix/)).toBeVisible();
  await generate(page).click();
  await expect.poll(async () => (await jobs()).filter(({ status }) => status === "completed").length).toBe(3);
  expect(calls()).toHaveLength(13);
  expect(calls()[12]).toMatch(/alinaword.*carmenword.*<lora:.*<lora:/);
});

test("each woman has her own clothes, hair and place, and is never there twice", async ({ page }) => {
  await open(page);
  await library(page).getByRole("button", { name: "Select Zoya" }).dragTo(seat(page, 1));
  await library(page).getByRole("button", { name: "Select Alina" }).dragTo(seat(page, 2));
  await expect(seat(page, 1)).toContainText("Zoya");
  await expect(seat(page, 2)).toContainText("Alina");
  await page.getByRole("button", { name: "Choose clothing for Zoya" }).click();
  await page.getByRole("list", { name: "Clothing" }).getByRole("button", { name: "Winter coat" }).click();
  await seat(page, 2).getByText("Hair, expression, pose, position").click();
  await page.getByLabel("Clothing of Alina", { exact: true }).selectOption("In my own words…");
  await page.getByLabel("Clothing of Alina in my own words").fill("a green silk dress");
  await page.getByLabel("Hairstyle of Alina", { exact: true }).selectOption("Ponytail");
  await expect(promptOf(page)).toHaveValue(/Zoya is on the left wearing a warm wool winter coat.*Alina, hair in a ponytail, is on the right wearing a green silk dress/);
  await page.getByRole("button", { name: "Swap Positions" }).click();
  await expect(promptOf(page)).toHaveValue(/Alina, hair in a ponytail, is on the left wearing a green silk dress.*Zoya is on the right wearing a warm wool/);

  await page.getByRole("button", { name: "Replace Zoya" }).click();
  await library(page).getByRole("button", { name: "Remove Alina" }).click(); // she is there already, so they change places
  await expect(seat(page, 2)).toContainText("Alina");
  await page.getByRole("button", { name: "Replace Zoya" }).click();
  await select(page, "Carmen");
  await expect(seat(page, 1)).toContainText("Carmen");
  await page.getByRole("button", { name: "Add Another Character" }).click();
  await select(page, "Zoya");
  await expect(seat(page, 3)).toContainText("Zoya");
  await expect(promptOf(page)).toHaveValue(/three distinct adult women/);
  await page.getByRole("button", { name: "Remove Zoya" }).first().click();
  await expect(library(page).getByRole("button", { name: "Select Zoya" })).toBeVisible();
  await page.getByRole("button", { name: "Reset Settings" }).click();
  await expect(generate(page)).toBeDisabled();
  await page.getByRole("button", { name: "Random Combination" }).click();
  await expect(generate(page)).toBeEnabled();
  await expect(library(page).locator("button[aria-pressed=true][aria-label^=Remove]")).toHaveCount(2);
});

test("a style LoRA, the prompt's buttons and the advanced settings reach the engine", async ({ page }) => {
  await open(page);
  await select(page, "Carmen");
  await library(page).getByLabel("Category").selectOption({ value: "photography" });
  await library(page).getByRole("button", { name: /^Select/ }).click();
  await expect(page.getByRole("group", { name: "Photography style" })).toContainText("Film Photography Style");
  await expect(library(page).getByLabel("Category").locator("option", { hasText: "Characters" })).toHaveCount(0);
  await page.getByRole("button", { name: "Choose a photography style" }).click();
  await expect(page.getByRole("list", { name: "Photography styles" }).getByRole("button")).toHaveCount(13);
  await page.getByRole("button", { name: "Black and white" }).click();
  await expect(promptOf(page)).toHaveValue(/black and white photograph.*monochrome/);
  await page.getByRole("button", { name: "Improve Prompt Locally" }).click();
  await expect(promptOf(page)).toHaveValue(/catchlights/);
  await promptOf(page).fill("carmenword, my own words");
  await page.getByRole("button", { name: "Generate Prompt" }).click();
  await expect(promptOf(page)).toHaveValue(/monochrome/);
  await promptOf(page).fill("carmenword, my own words");
  await page.getByText("Advanced Settings").click();
  await page.getByLabel("Steps").fill("12");
  await page.getByLabel("Seed").fill("77");
  await page.getByRole("button", { name: "Fast", exact: true }).click();
  await generate(page).click();
  await done(page);
  expect(calls()).toHaveLength(1);
  expect(calls()[0]).toMatch(/-p\|carmenword, my own words<lora:.*<lora:.*-W\|832\|-H\|1216\|--steps\|12\|.*--seed\|77\|/);
});

test("a saved combination comes back with every setting, also after a restart", async ({ page }) => {
  await open(page);
  await select(page, "Alina");
  await select(page, "Zoya");
  await page.getByRole("button", { name: "Choose clothing for Alina" }).click();
  await page.getByRole("list", { name: "Clothing" }).getByRole("button", { name: "Business suit" }).click();
  await page.getByLabel("Strength of Zoya").fill("0.9");
  await generate(page).click();
  await done(page);
  const wanted = await promptOf(page).inputValue();
  await output(page).getByRole("button", { name: "Save Combination" }).click();
  await page.getByRole("dialog").getByLabel("Name").fill("Office friends");
  await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click();
  await expectLoaded(saved(page, "Office friends").locator("img").first());

  await studio.stop();
  await studio.launch();
  await page.evaluate(() => localStorage.clear());
  await page.goto("about:blank");
  await open(page);
  await page.getByRole("button", { name: "Reset Settings" }).click();
  await page.getByRole("button", { name: "Use combination Office friends" }).click();
  await expect(promptOf(page)).toHaveValue(wanted);
  await expect(page.getByLabel("Strength of Zoya")).toHaveValue("0.9");
  const [first] = await jobs();
  await generate(page).click();
  await expect.poll(async () => (await jobs()).filter(({ status }) => status === "completed").length).toBe(2);
  const [second] = await jobs();
  const same = ({ prompt, model, aspectRatio, settings }: typeof first) => ({ prompt, model, aspectRatio, seed: settings!.seed, steps: settings!.steps, loras: settings!.loras, people: settings!.people, negative: settings!.negativePrompt });
  expect(same(second)).toEqual(same(first));

  // Everything that can be done with it. The files stay.
  await page.getByRole("button", { name: "Duplicate Office friends", exact: true }).click();
  await page.getByRole("button", { name: "Rename Office friends (copy)" }).click();
  await page.getByLabel("New name").fill("Second");
  await page.getByLabel("New name").press("Enter");
  await page.getByRole("button", { name: "Favorite Second" }).click();
  await expect(page.getByRole("list", { name: "My Combinations" }).getByRole("listitem").first()).toContainText("Second");
  await page.getByRole("button", { name: "Edit Second" }).click();
  await page.getByRole("button", { name: "Remove Zoya" }).first().click();
  await page.getByRole("button", { name: "Save Changes" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click();
  await expect(saved(page, "Second")).toContainText("Alina");
  await expect(saved(page, "Second")).not.toContainText("Zoya");
  await page.getByRole("button", { name: "Remove Second" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove", exact: true }).click();
  await expect(saved(page, "Second")).toHaveCount(0);
  await expect(saved(page, "Office friends")).toHaveCount(1);
  for (const name of ["alina", "carmen", "zoya", "film_photography_style"]) expect(existsSync(at("loras", `${name}.safetensors`))).toBe(true);
});

test("it opens from Women Studio, Image Generation, the LoRA Manager, the history and a picture", async ({ page }) => {
  await open(page);
  await select(page, "Alina");
  await select(page, "Carmen");
  await generate(page).click();
  await done(page);
  await page.getByRole("button", { name: "Reset Settings" }).click();

  await page.getByRole("link", { name: "History" }).click();
  await page.getByRole("region", { name: "History" }).getByRole("button", { name: "Open in LoRA Mixer" }).click();
  await expect(page).toHaveURL(`${studio.url}/lora-mixer`);
  await expect(seat(page, 2)).toContainText("Carmen");
  await expect(page.getByLabel("Seed")).toHaveValue(String((await jobs())[0].settings!.seed));

  await page.getByRole("link", { name: "Women Studio" }).click();
  await page.getByRole("button", { name: "Select Zoya" }).click();
  await page.getByRole("button", { name: "Open in LoRA Mixer" }).click();
  await expect(seat(page, 1)).toContainText("Zoya");
  await expect(seat(page, 2)).not.toContainText("Carmen");

  await page.getByRole("navigation").getByText("LoRA Manager").click();
  await page.getByRole("dialog").getByRole("button", { name: /^Open carmen.* in LoRA Mixer$/i }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(seat(page, 1)).toContainText("Carmen");

  await page.getByRole("link", { name: "Image Generation" }).click();
  await page.getByRole("button", { name: "Open in LoRA Mixer", exact: true }).first().click();
  await expect(page).toHaveURL(`${studio.url}/lora-mixer`);
});

test("it works on a phone, a tablet and a wide screen", async ({ page }) => {
  await open(page);
  await select(page, "Alina");
  await select(page, "Carmen");
  for (const [width, height] of [[375, 720], [820, 1100], [1280, 800], [1920, 1080]]) {
    await page.setViewportSize({ width, height });
    await noSideways(page);
    await expect(generate(page)).toBeVisible();
    if (process.env.AZULEJO_SHOTS) await page.screenshot({ path: path.join(process.env.AZULEJO_SHOTS, `lora-mixer-${width}.png`) });
  }
});
