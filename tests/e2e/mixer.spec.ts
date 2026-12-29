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
const saved = (page: Page, name: string) => page.getByRole("list", { name: "My Looks" }).getByRole("listitem", { name, exact: true });
const promptOf = (page: Page) => page.getByLabel("Prompt", { exact: true });
const generate = (page: Page) => page.getByRole("button", { name: "Generate Image", exact: true });
const select = (page: Page, name: string) => library(page).getByRole("button", { name: `Select ${name}`, exact: true }).click();
const done = (page: Page) => expectLoaded(output(page).getByRole("button", { name: "Open full screen" }).getByRole("img"));
const open = async (page: Page) => {
  await page.goto(`${studio.url}/lora-mixer`);
  await expect(library(page).getByRole("listitem")).toHaveCount(3);
  await page.getByLabel("Show technical details").check();
};
const gallery = async (page: Page, name: string) => {
  await page.getByRole("button", { name: `Change ${name}` }).click();
  return page.getByRole("dialog");
};
/** One card of a gallery, and then its button. */
const pick = async (page: Page, name: string, card: string) => {
  const dialog = await gallery(page, name);
  await dialog.getByRole("button", { name: card, exact: true }).click();
  await dialog.getByRole("button", { name: "Apply selection" }).click();
  await expect(dialog).toHaveCount(0);
};
const box = (page: Page, name: string) => page.getByRole("group", { name, exact: true });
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
  await page.getByRole("button", { name: "More scenes…" }).click();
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
  await page.getByRole("dialog").getByRole("button", { name: "Winter coat", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Alina", exact: true }).click();
  await page.getByLabel("In your own words").fill("a green silk dress");
  await page.getByRole("button", { name: "Use these words" }).click();
  await page.getByRole("button", { name: "Apply selection" }).click();
  await seat(page, 2).getByText("Hair, expression, pose, accessory, position").click();
  await page.getByLabel("Hairstyle of Alina", { exact: true }).selectOption("Ponytail");
  await expect(promptOf(page)).toHaveValue(/Zoya is on the left wearing a warm camel wool winter coat and a scarf.*Alina, hair in a ponytail, is on the right wearing a green silk dress/);
  await page.getByRole("button", { name: "Swap Positions" }).click();
  await expect(promptOf(page)).toHaveValue(/Alina, hair in a ponytail, is on the left wearing a green silk dress.*Zoya is on the right wearing a warm camel wool/);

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
  await page.getByRole("button", { name: "Reset Combination" }).click();
  await expect(generate(page)).toBeDisabled();
  await page.getByText("Examples and quick starts").click();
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
  await pick(page, "Photography style", "Black and white");
  await expect(box(page, "Photography style")).toContainText("Combined preset");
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
  await page.getByRole("dialog").getByRole("button", { name: "Black business suit", exact: true }).click();
  await page.getByRole("button", { name: "Apply selection" }).click();
  await page.getByLabel("Strength of Zoya").fill("0.9");
  await pick(page, "Lighting", "Candlelight");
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
  await page.getByRole("button", { name: "Reset Combination" }).click();
  await page.getByRole("button", { name: "Use combination Office friends" }).click();
  await expect(promptOf(page)).toHaveValue(wanted);
  await expect(page.getByLabel("Strength of Zoya")).toHaveValue("0.9");
  await expect(box(page, "Lighting")).toContainText("Candlelight");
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
  await expect(page.getByRole("list", { name: "My Looks" }).getByRole("listitem").first()).toContainText("Second");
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
  await page.getByRole("button", { name: "Reset Combination" }).click();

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
  for (const [width, height] of [[375, 720], [390, 844], [820, 1180], [1280, 800], [1440, 900], [1920, 1080]]) {
    await page.setViewportSize({ width, height });
    await noSideways(page);
    await expect(generate(page)).toBeVisible();
    if (process.env.AZULEJO_SHOTS) await page.screenshot({ path: path.join(process.env.AZULEJO_SHOTS, `lora-mixer-${width}.png`) });
  }
});

test("a whole photograph is chosen by pictures, without a written word", async ({ page }) => {
  await open(page);
  await select(page, "Alina");
  await select(page, "Carmen");
  const boxes = ["Clothing", "Photography style", "Background", "Lighting", "Poses", "Accessories", "Additional LoRAs"];
  for (const name of boxes) await expect(page.getByRole("button", { name: `Automatic ${name}` })).toHaveAttribute("aria-pressed", "true");
  const heights = await Promise.all(boxes.map(async (name) => Math.round((await box(page, name).boundingBox())!.height)));
  expect(new Set(heights).size).toBe(1);

  // Clothes, for each of them.
  let dialog = await gallery(page, "Clothing");
  await dialog.getByRole("button", { name: "Alina", exact: true }).click();
  await dialog.getByRole("button", { name: "Red evening dress", exact: true }).click();
  await dialog.getByRole("button", { name: "purple", exact: true }).click();
  await dialog.getByRole("button", { name: "velvet", exact: true }).click();
  await dialog.getByRole("button", { name: "Carmen", exact: true }).click();
  await dialog.getByRole("button", { name: "White elegant dress", exact: true }).click();
  await dialog.getByRole("button", { name: "Favorite White elegant dress" }).click();
  await expect(dialog.getByRole("button", { name: "Favorite White elegant dress" })).toHaveAttribute("aria-pressed", "true");
  await expect(promptOf(page)).not.toHaveValue(/velvet/); // only after "Apply selection"
  await dialog.getByRole("button", { name: "Apply selection" }).click();
  await expect(promptOf(page)).toHaveValue(/Alina is on the left wearing an elegant long purple velvet evening dress.*Carmen is on the right wearing an elegant white dress/);

  // A place, found by searching. The rest follows it.
  dialog = await gallery(page, "Background");
  await dialog.getByLabel("Search the gallery").fill("tria");
  await expect(dialog.getByRole("button", { name: /^Favorite / })).toHaveCount(1);
  await dialog.getByRole("button", { name: "Triana Bridge", exact: true }).click();
  await dialog.getByRole("button", { name: "Apply selection" }).click();
  await expect(promptOf(page)).toHaveValue(/by the Triana Bridge in Seville.*blue hour light/);
  await expect(box(page, "Lighting")).toContainText("Automatic: blue hour light");

  // Style with its camera, and light with its controls.
  dialog = await gallery(page, "Photography style");
  await dialog.getByRole("button", { name: "Cinematic photography", exact: true }).click();
  await dialog.getByRole("group", { name: "Lens" }).getByRole("button", { name: /^85mm/ }).click();
  await dialog.getByRole("group", { name: "Focus" }).getByRole("button", { name: "Shallow depth of field" }).click();
  await dialog.getByRole("button", { name: "Apply selection" }).click();
  dialog = await gallery(page, "Lighting");
  for (const image of (await dialog.locator("li img").all()).slice(0, 4)) await expectLoaded(image);
  await dialog.getByRole("button", { name: "Golden hour", exact: true }).click();
  await dialog.getByLabel("Warmth").fill("2");
  await dialog.getByLabel("Light direction").selectOption("From the left");
  await dialog.getByRole("button", { name: "Apply selection" }).click();
  await expect(promptOf(page)).toHaveValue(/cinematic film still.*golden hour sunlight.*\(warm golden color temperature:1\.3\), light coming from the left.*85mm portrait lens, shallow depth of field/);

  // A LoRA for the whole picture.
  await page.getByRole("button", { name: "Open the gallery: Additional LoRAs" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByRole("group", { name: "Categories" }).getByRole("button", { name: "Makeup" }).click();
  await expect(dialog).toContainText("No LoRA for makeup is installed");
  await dialog.getByRole("button", { name: "All", exact: true }).click();
  await expect(dialog.getByRole("region", { name: "Installed LoRAs" }).getByRole("listitem")).toHaveCount(1); // characters aren't offered here
  await dialog.getByRole("button", { name: /^Add Film/ }).click();
  await dialog.getByLabel(/^Strength of Film/).fill("0.4");
  await dialog.getByRole("button", { name: "Apply selection" }).click();
  await expect(box(page, "Additional LoRAs")).toContainText("Installed LoRA");
  expect(calls()).toHaveLength(0);
  await generate(page).click();
  await done(page);
  const [scene, alina] = calls();
  for (const part of ["by the Triana Bridge", "golden hour sunlight", "cinematic film still", "85mm portrait lens"]) expect(scene).toContain(part);
  expect(scene).toMatch(/<lora:[^>]+:0\.4>/);
  expect(alina).toMatch(/alinaword.*purple velvet/);
  expect(alina).not.toMatch(/elegant white dress/);

  // What was used and marked is offered first, also in another browser.
  await page.evaluate(() => localStorage.clear());
  await page.goto("about:blank");
  await open(page);
  dialog = await gallery(page, "Background");
  await dialog.getByRole("button", { name: "Recently used" }).click();
  await expect(dialog.getByRole("button", { name: "Triana Bridge", exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "All", exact: true }).click();
  await dialog.getByLabel("Another place").fill("in a small bookshop in Lisbon");
  await dialog.getByRole("button", { name: "Save as a new place" }).click();
  await expect(dialog.getByRole("region", { name: "My places" }).getByRole("button", { name: "Small bookshop in Lisbon", exact: true })).toHaveAttribute("aria-pressed", "true");
  await dialog.getByRole("button", { name: "Apply selection" }).click();
  await select(page, "Zoya");
  await expect(promptOf(page)).toHaveValue(/in a small bookshop in Lisbon/);
  await page.reload();
  await page.getByRole("button", { name: "Choose clothing for Zoya" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Favorites", exact: true }).click();
  await expect(page.getByRole("dialog").getByRole("button", { name: "White elegant dress", exact: true })).toBeVisible();
});

test("complete looks and Surprise Me choose everything, and the user's own prompt stays", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Surprise Me" }).click();
  await expect(generate(page)).toBeEnabled();
  await expect(page.getByRole("button", { name: "Automatic Background" })).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: "Reset Combination" }).click();
  await select(page, "Alina");
  await select(page, "Carmen");
  const looks = page.getByRole("list", { name: "Presets", exact: true });
  await expect(looks.getByRole("button")).toHaveCount(12);
  await page.getByRole("button", { name: "Show all 24 presets" }).click();
  await expect(looks.getByRole("button")).toHaveCount(24);
  for (const image of await looks.locator("img").all()) { await image.scrollIntoViewIfNeeded(); await expectLoaded(image); }
  await looks.getByRole("button", { name: "Seville Golden Hour" }).click();
  await expect(looks.getByRole("button", { name: "Seville Golden Hour" })).toHaveAttribute("aria-pressed", "true");
  await expect(promptOf(page)).toHaveValue(/Plaza de España.*Alina.*red evening dress.*Carmen.*white dress.*golden hour/);
  expect(calls()).toHaveLength(0);

  const text = await promptOf(page).inputValue();
  await promptOf(page).fill(`${text} A white dove flies above them.`);
  await pick(page, "Lighting", "Moonlight");
  await expect(promptOf(page)).toHaveValue(/cool moonlight at night.*A white dove flies above them\./);
  await expect(promptOf(page)).not.toHaveValue(/golden hour/);
  await looks.getByRole("button", { name: "Business Women" }).click();
  await expect(promptOf(page)).toHaveValue(/executive office.*Alina.*light grey business suit.*Carmen.*black business suit.*A white dove/);
  await page.getByRole("button", { name: "Clear Background" }).click();
  await expect(promptOf(page)).not.toHaveValue(/executive office/);
  await page.getByRole("button", { name: "Reset Prompt" }).click();
  await expect(promptOf(page)).not.toHaveValue(/dove/);
  await page.getByRole("button", { name: "Save Combination" }).first().click();
  await page.getByRole("dialog").getByLabel("Name").fill("Office");
  await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click();
  await expect(saved(page, "Office")).toBeVisible();
  for (const [width, height] of [[375, 720], [820, 1100]]) {
    await page.setViewportSize({ width, height });
    const dialog = await gallery(page, "Background");
    await noSideways(page);
    expect(await dialog.evaluate((each) => each.scrollWidth - each.clientWidth)).toBeLessThanOrEqual(0);
    await expect(dialog.getByRole("button", { name: "Apply selection" })).toBeInViewport();
    await dialog.getByRole("button", { name: "Cancel" }).click();
  }
});

test("shows every proposed LoRA before anything is downloaded, also from inside a gallery", async ({ page }) => {
  await page.route("**/api/mixer/offers/*/*", (route) => route.fulfill({ status: 404, body: "" })); // no pictures from outside in a test
  await page.route("**/api/mixer/offers", async (route) => { const response = await route.fetch(); await route.fulfill({ response, json: { ...(await response.json()), key: "missing" } }); });
  const sent: string[] = [];
  page.on("request", (request) => { if (request.method() !== "GET" && request.url().includes("/api/mixer/offers")) sent.push(request.postData() ?? ""); });
  await page.goto(`${studio.url}/lora-mixer`);
  await page.getByRole("button", { name: "Get more LoRAs" }).click();
  const screen = page.getByRole("dialog", { name: "More LoRAs" });
  await expect(screen.getByText("Civitai needs your API key")).toBeVisible();
  await expect(screen.getByRole("button", { name: "Approve and install all compatible LoRAs" })).toBeVisible();
  const dress = screen.getByRole("listitem", { name: "Flamenco dress" });
  for (const fact of ["SDXL 1.0", "228.5 MB", "0.80", "fl4m3nca, flamenco dress", "credit the creator"]) await expect(dress).toContainText(fact);
  await expect(dress.getByRole("link")).toHaveAttribute("href", /^https:\/\/civitai\.com\/models\/1203491/);
  await dress.getByRole("checkbox").uncheck();
  await expect(screen.getByRole("button", { name: /^Approve and install \d+ LoRAs$/ })).toBeVisible();
  await screen.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "Open the gallery: Lighting" }).click();
  await page.getByRole("button", { name: "Discover more" }).click();
  await expect(screen.getByRole("listitem", { name: "Rembrandt light" })).toBeVisible();
  await expect(screen.getByRole("listitem", { name: "Flamenco dress" })).toHaveCount(0);
  expect(sent).toEqual([]);
  expect(((await (await fetch(`${studio.url}/api/local`)).json()) as { downloads: unknown[] }).downloads).toEqual([]);
});

test("a photograph, a preset and one click are enough, and nothing technical is shown", async ({ page }) => {
  await page.goto(`${studio.url}/lora-mixer`);
  await expect(library(page).getByRole("listitem")).toHaveCount(3);
  for (const hidden of ["Prompt", "Steps", "Sampler", "Seed"]) await expect(page.getByLabel(hidden, { exact: true })).toHaveCount(0);
  const buttons = page.getByRole("group", { name: "Combination", exact: true });
  await expect(buttons.getByRole("button")).toHaveText(["Surprise Me", "Recommend Combination", "Save Combination", "Reset Combination", "Reuse Previous Settings"]);
  await expect(buttons.getByRole("button", { name: "Reuse Previous Settings" })).toBeDisabled();
  await select(page, "Alina");
  await page.getByRole("list", { name: "Presets", exact: true }).getByRole("button", { name: "Professional business portrait" }).click();
  await expect(box(page, "Clothing")).toContainText("Grey business suit");
  await expect(box(page, "Poses")).toContainText("Arms crossed");
  await pick(page, "Accessories", "Glasses");
  await page.getByLabel("How strongly: Lighting").fill("1.3");
  await generate(page).click();
  await done(page);
  expect(calls()[0]).toMatch(/alinaword.*standing with her arms crossed wearing an elegant light grey business suit, with elegant thin-framed eyeglasses.*\(soft studio softbox lighting:1\.3\)/);
  await expect(output(page)).toContainText(/Made in \d+ seconds/);
  await expect(page.locator("main")).not.toContainText(/\.safetensors|alinaword|euler/);

  // The last settings come back, as a new variation.
  await buttons.getByRole("button", { name: "Reset Combination" }).click();
  await expect(generate(page)).toBeDisabled();
  await buttons.getByRole("button", { name: "Reuse Previous Settings" }).click();
  await expect(box(page, "Accessories")).toContainText("Glasses");
  await expect(page.getByText(/Takes about \d+ seconds\./)).toBeVisible();
  await generate(page).click();
  await expect.poll(async () => (await jobs()).filter(({ status }) => status === "completed").length).toBe(2);
  const [again, first] = await jobs();
  expect(again.prompt).toBe(first.prompt);
  expect(again.settings!.seed).not.toBe(first.settings!.seed);

  // Saved as a preset of her own, it dresses somebody else.
  await buttons.getByRole("button", { name: "Save Combination" }).click();
  await page.getByRole("dialog").getByLabel("Name").fill("My office");
  await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click();
  await buttons.getByRole("button", { name: "Reset Combination" }).click();
  await select(page, "Zoya");
  await page.getByRole("list", { name: "Your own presets" }).getByRole("button", { name: "Use the look of My office" }).click();
  await expect(seat(page, 1)).toContainText("Zoya");
  await expect(box(page, "Accessories")).toContainText("Glasses");
});

test("what doesn't go together is explained, and one click puts it right", async ({ page }) => {
  await page.goto(`${studio.url}/lora-mixer`);
  await page.getByRole("list", { name: "Presets", exact: true }).getByRole("button", { name: "Modern office" }).click();
  await expect(page.getByText("Now click a woman’s photograph.")).toBeVisible();
  await page.getByRole("button", { name: "Show all 24 presets" }).click();
  await page.getByRole("button", { name: "Two women together" }).first().click();
  await expect(page.getByText("Click the photographs of two women.")).toBeVisible();
  await select(page, "Alina");
  await select(page, "Carmen");
  const advice = page.getByRole("region", { name: "Do these go together?" });
  await expect(advice).toHaveCount(0);
  const dialog = await gallery(page, "Poses");
  await dialog.getByRole("button", { name: "Everyone" }).click();
  await dialog.getByRole("button", { name: "Over the shoulder", exact: true }).click();
  await dialog.getByRole("button", { name: "Apply selection" }).click();
  await expect(advice).toContainText("Alina and Carmen: in this pose her face can be turned away");
  await advice.getByRole("button", { name: "Let them look at the camera" }).click();
  await expect(advice).toHaveCount(0);
  await page.getByText("How several women stay themselves").click();
  await expect(page.getByText(/What it can’t promise/)).toBeVisible();
  await page.getByRole("button", { name: "Reset Combination" }).click();
  await page.getByRole("button", { name: "Recommend Combination" }).click();
  await expect(page.getByText("Select a woman’s photograph first. Then the studio finds what suits her.")).toBeVisible();
  await select(page, "Zoya");
  await page.getByRole("button", { name: "Recommend Combination" }).click();
  await expect(page.getByText(/^Recommended: /)).toBeVisible();
  for (const name of ["Clothing", "Photography style", "Background", "Lighting", "Poses"]) await expect(page.getByRole("button", { name: `Automatic ${name}` })).toHaveAttribute("aria-pressed", "false");
  expect(calls()).toHaveLength(0);
});

test("cuts nothing off in the characters' cards, however wide the page is", async ({ page }) => {
  await open(page);
  await select(page, "Alina");
  await select(page, "Carmen");
  for (const n of [1, 2]) await seat(page, n).getByText("Hair, expression, pose, accessory, position").click();
  for (const width of [1920, 1440, 1280, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const n of [1, 2]) await expect.poll(() => seat(page, n).evaluate((card) => {
      const edge = card.getBoundingClientRect();
      return [...card.querySelectorAll("button, input, output, summary, select, p")].filter((each) => each.checkVisibility() && (each.getBoundingClientRect().right > edge.right + 0.5 || each.getBoundingClientRect().left < edge.left - 0.5)).map((each) => each.textContent);
    }), `Character ${n} at ${width}`).toEqual([]);
  }
});
