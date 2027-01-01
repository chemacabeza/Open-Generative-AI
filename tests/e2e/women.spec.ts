import type { Page } from "@playwright/test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import type { JobList } from "../../src/lib/jobs";
import type { PromptState } from "../../src/lib/prompts";
import type { WomenState } from "../../src/lib/women";
import { fakeCheckpoint, TENSORS } from "../support/fakeCheckpoint";
import { fakeEngine } from "../support/fakeEngine";
import { fakeLora } from "../support/fakeLora";
import { FakeOllama } from "../support/fakeOllama";
import { FakeCivitai } from "../support/fakeRemote";
import { expect, expectLoaded, StudioServer, test } from "./studio";

// Women Studio: from a portrait to a photograph, with stand-ins for the engine and Civitai.

let root: string;
let studio: StudioServer;
let civitai: FakeCivitai;
const at = (...parts: string[]) => path.join(root, ...parts);
const calls = () => { try { return readFileSync(at("engine/calls"), "utf8").trim().split("\n"); } catch { return []; } };
const post = (url: string, body: object, method = "POST") => fetch(`${studio.url}${url}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((response) => response.json());

test.setTimeout(30_000);
test.use({ actionTimeout: 6000 });
test.beforeEach(async () => {
  root = mkdtempSync(path.join(tmpdir(), "azulejo women "));
  for (const folder of ["loras", "training"]) mkdirSync(at(folder));
  fakeCheckpoint(at("models/RealVisXL.safetensors"), TENSORS.sdxl);
  const file = (name: string) => readFileSync(fakeLora(at("loras", `${name}.safetensors`), name));
  const picture = (id: number, red: number) => sharp({ create: { width: 90, height: 120, channels: 3, background: { r: red, g: 120, b: 150 } } }).png().toBuffer().then((bytes) => ({ id, bytes }));
  civitai = await new FakeCivitai().start();
  const person = async (id: number, name: string, bytes: Buffer, words: string[] = []) => ({ id, name, description: "<p>A completely fictional character, portrayed as a woman from Spain and depicted as being 27 years old.</p>", versions: [{ id: id * 10, name: "V1", words, files: [{ id: id * 100, bytes }], images: [await picture(id * 1000, id * 12), await picture(id * 1000 + 1, id * 14)] }] });
  civitai.models = [await person(11, "alina", file("alina")), await person(12, "carmen", file("carmen"), ["carmenword"]), await person(13, "zoya", file("zoya")), await person(14, "nuria", readFileSync(fakeLora(at("nuria.safetensors"), "nuria")), ["nuriaword"])];
  civitai.models[3].author = "someone-new";
  file("lucia_lora");
  studio = await StudioServer.start({ HOME: root, AZULEJO_ENGINE_DIR: fakeEngine(at("engine")), AZULEJO_LORA_FOLDER: at("loras"), AZULEJO_MODEL_FOLDER: at("models"), AZULEJO_TRAINING_FOLDER: at("training"), AZULEJO_CIVITAI_URL: civitai.url, CIVITAI_API_KEY: civitai.key, HF_TOKEN: "" });
  // What the user did long ago: scanned the folders, added the model, and imported the pictures.
  await post("/api/local/scan", {});
  await expect.poll(async () => ((await (await fetch(`${studio.url}/api/local`)).json()) as { loras: unknown[] }).loras.length).toBe(4);
  const { found } = (await (await fetch(`${studio.url}/api/local`)).json()) as { found: { id: number; name: string }[] };
  await post("/api/local/scan", { id: found.find(({ name }) => name === "RealVisXL")!.id }, "PUT");
  await post("/api/previews", { action: "import", creator: "maker" });
  await post("/api/local/download-folder", { path: at("loras") }, "PUT");
  await expect.poll(async () => ((await (await fetch(`${studio.url}/api/women`)).json()) as { women: unknown[] }).women.length).toBe(3);
  // Every picture has arrived, so a restart can't interrupt the import.
  await expect.poll(async () => ((await (await fetch(`${studio.url}/api/prompts`)).json()) as PromptState).progress).toMatchObject({ references: 6, missing: 0 });
});
test.afterEach(async () => {
  await studio.dispose();
  civitai.stop();
  rmSync(root, { recursive: true, force: true });
});

const portraits = (page: Page) => page.getByRole("list", { name: "Portraits" }).getByRole("listitem");
const settings = (page: Page) => page.getByRole("region", { name: "Settings" });
const stage = (page: Page) => page.getByRole("region", { name: "Photograph" });
const made = (page: Page, name: string) => page.getByRole("list", { name: `Photographs of ${name}` }).getByRole("listitem");
const generate = (page: Page) => page.getByRole("button", { name: "Generate Image", exact: true });
const shot = async (page: Page, name: string) => void (process.env.AZULEJO_SHOTS && (await page.screenshot({ path: path.join(process.env.AZULEJO_SHOTS, `${name}.png`) })));
const open = async (page: Page) => {
  await page.goto(`${studio.url}/women-studio`);
  await expect(portraits(page)).toHaveCount(3);
};

test("one click on a portrait and one on Generate Image make a photograph", async ({ page }) => {
  await open(page);
  await expect(page).toHaveTitle(/Women Studio/);
  await expect(page.getByRole("link", { name: "Women Studio" })).toHaveAttribute("aria-current", "page");
  await expectLoaded(portraits(page).first().getByRole("button", { name: "Select Alina" }).locator("img"));
  await page.getByRole("button", { name: "Select Carmen" }).click();
  await expect(page.getByRole("button", { name: "Select Carmen" })).toHaveAttribute("aria-pressed", "true");
  await generate(page).dblclick(); // the second click must not make another one
  await expectLoaded(stage(page).getByRole("button", { name: "Open full screen" }).getByRole("img", { name: "Carmen: Automatic" }));
  await expect(made(page, "Carmen")).toHaveCount(1);
  expect(calls()).toHaveLength(1);
  const [call] = calls();
  expect(call).toContain("|-p|carmenword, A photorealistic professional portrait of an adult woman, natural facial expression,");
  expect(call).toContain(":0.7>|-n|Blurry, low resolution,");
  expect(call).toContain("|-W|832|-H|1216|--steps|30|--cfg-scale|6.5|--sampling-method|euler_a|");
  expect(call).toContain("RealVisXL.safetensors");
  await shot(page, "women-studio");

  // It is part of the same studio.
  await page.getByRole("link", { name: "History" }).click();
  await expect(page).toHaveURL(`${studio.url}/#/history`);
  await expect(page.getByRole("region", { name: "History" }).getByRole("listitem")).toHaveCount(1);
  await page.goBack();
  await expect(page).toHaveURL(`${studio.url}/women-studio`);
  await expect(made(page, "Carmen")).toHaveCount(1);
});

test("styles, clothes and places change the prompt, and are remembered for each woman", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Select Alina" }).click();
  await settings(page).getByText("Advanced Settings").click();
  const prompt = settings(page).getByLabel("Prompt", { exact: true });
  await settings(page).getByText("Elegant evening", { exact: true }).click();
  await expect(prompt).toHaveValue(/long evening dress.*lobby of a luxury hotel/);
  await settings(page).getByLabel("Clothing", { exact: true }).selectOption("Jeans and shirt");
  await settings(page).getByLabel("Location", { exact: true }).selectOption("Plaza de España");
  await settings(page).getByLabel("Expression", { exact: true }).selectOption("Smiling");
  await settings(page).getByLabel("Pose", { exact: true }).selectOption("Walking");
  await settings(page).getByLabel("Camera", { exact: true }).selectOption("Full body");
  await settings(page).getByLabel("Lighting", { exact: true }).selectOption("Golden hour");
  await expect(prompt).toHaveValue(/^A photorealistic full-body photograph, head to toe, of an adult woman, walking towards the camera, warm gentle smile, .*blue jeans and a light shirt.*Plaza de España.*golden hour/);
  await settings(page).getByRole("button", { name: "Improve Prompt" }).click();
  await expect(prompt).toHaveValue(/catchlights/);
  await settings(page).getByRole("button", { name: "Save Favorite" }).click();
  await expect(settings(page).getByRole("list", { name: "Favorite looks" }).getByRole("listitem")).toHaveCount(1);
  await portraits(page).filter({ hasText: "Alina" }).getByRole("button", { name: "Favorite: Alina" }).click();
  await generate(page).click();
  await expect(made(page, "Alina")).toHaveCount(1);
  await expect.poll(() => calls().at(-1)).toContain("blue jeans and a light shirt");
  await expectLoaded(stage(page).getByRole("img", { name: /Alina: Elegant evening, Jeans and shirt/ }));

  // Someone else starts from automatic.
  await page.getByRole("button", { name: "Select Zoya" }).click();
  await expect(settings(page).getByLabel("Clothing", { exact: true })).toHaveValue("auto");
  await expect(made(page, "Zoya")).toHaveCount(0);

  // Everything is still there after a crash of the server and in a new page.
  await expect.poll(async () => ((await (await fetch(`${studio.url}/api/women`)).json()) as WomenState).women[0].prefs.improved).toBe(true);
  await studio.stop();
  await studio.launch();
  await page.reload();
  await page.getByRole("button", { name: "Only favorites" }).click();
  await expect(portraits(page)).toHaveCount(1);
  await page.getByRole("button", { name: "Select Alina" }).click();
  await expect(settings(page).getByLabel("Location", { exact: true })).toHaveValue("plaza-espana");
  await expect(made(page, "Alina")).toHaveCount(1);
  await expect(settings(page).getByRole("list", { name: "Favorite looks" }).getByRole("listitem")).toHaveCount(1);
  await settings(page).getByRole("button", { name: "Reset Settings" }).click();
  await expect(settings(page).getByLabel("Location", { exact: true })).toHaveValue("auto");
  await settings(page).getByRole("list", { name: "Favorite looks" }).getByRole("button").first().click();
  await expect(settings(page).getByLabel("Location", { exact: true })).toHaveValue("plaza-espana");
  await page.getByRole("button", { name: "Only favorites" }).click();
  await page.getByLabel("Search by name").fill("zo");
  await expect(portraits(page)).toHaveCount(1);
});

test("makes several, another one, and random looks, and shows them one after the other", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Select Zoya" }).click();
  await settings(page).getByRole("button", { name: "Surprise Me" }).click();
  await expect(settings(page).getByLabel("Clothing", { exact: true })).not.toHaveValue("auto");
  const before = await settings(page).getByLabel("Clothing", { exact: true }).inputValue();
  await settings(page).getByRole("button", { name: "Random Location" }).click();
  await expect(settings(page).getByLabel("Clothing", { exact: true })).toHaveValue(before);
  await settings(page).getByRole("button", { name: "Random Outfit" }).click();
  await settings(page).getByRole("button", { name: "Random Style" }).click();
  await expect(settings(page).getByRole("radio", { name: "Automatic" })).not.toBeChecked();
  await settings(page).getByRole("button", { name: "Reset Settings" }).click();
  await settings(page).getByRole("button", { name: "Generate 4 Images" }).click();
  await expect(made(page, "Zoya")).toHaveCount(4);
  await expect(settings(page).getByRole("button", { name: "Generate Another" })).toBeEnabled();
  await settings(page).getByRole("button", { name: "Generate Another" }).click();
  await expect(made(page, "Zoya").getByRole("button", { name: "Show Automatic" })).toHaveCount(5, { timeout: 15_000 });
  const seeds = calls().map((call) => /--seed\|(\d+)/.exec(call)![1]);
  expect(new Set(seeds).size).toBe(5);

  await stage(page).getByRole("button", { name: "Next photograph" }).click();
  await expect(made(page, "Zoya").nth(1).getByRole("button")).toHaveAttribute("aria-current", "true");
  await stage(page).getByRole("button", { name: "Full Screen", exact: true }).click();
  const viewer = page.getByRole("dialog", { name: "Photographs of Zoya, full screen" });
  await expect(viewer.getByText("2 of 5")).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(viewer.getByText("3 of 5")).toBeVisible();
  await viewer.getByRole("button", { name: "Close" }).click();
  const download = page.waitForEvent("download");
  await stage(page).getByRole("link", { name: "Download Image" }).click();
  expect((await download).suggestedFilename()).toMatch(/^azulejo-.*\.png$/);
  await stage(page).getByRole("button", { name: "Use as cover" }).click();
  await expect(page.getByRole("button", { name: "Select Zoya" }).locator("img")).toHaveAttribute("src", /lora=/);
  await stage(page).getByRole("button", { name: "Open Image Folder" }).click();
  await expect(page.getByRole("dialog", { name: "Your image folder" }).getByText(path.join(studio.dataDir, "images"))).toBeVisible();
});

test("adds a woman from a LoRA here, from a file and from Civitai, and nobody twice", async ({ page }) => {
  await open(page);
  const dialog = page.getByRole("dialog");
  const add = page.getByRole("button", { name: "+ Add Another Woman" });
  const agree = () => dialog.getByRole("checkbox", { name: /She is an adult/ }).check();
  await add.click();
  await dialog.getByRole("button", { name: "A LoRA on this computer" }).click();
  await dialog.getByRole("list", { name: "LoRAs to add" }).getByRole("button", { name: /Lucia/ }).click();
  await expect(dialog.getByText("None are published")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Add her" })).toBeDisabled();
  await agree();
  await dialog.getByRole("button", { name: "Add her" }).click();
  await expect(page.getByRole("button", { name: "Select Lucia" })).toHaveAttribute("aria-pressed", "true");
  await generate(page).click();
  await expect(made(page, "Lucia").getByRole("button", { name: "Show Automatic" })).toHaveCount(1);

  await add.click();
  await dialog.getByRole("button", { name: "A LoRA file" }).click();
  writeFileSync(at("clara.safetensors"), readFileSync(fakeLora(at("source.safetensors"), "clara")));
  await dialog.getByLabel("LoRA file").setInputFiles(at("clara.safetensors"));
  await dialog.getByLabel("Trigger words, if you know them").fill("claraword");
  await agree();
  await dialog.getByRole("button", { name: "Add her" }).click();
  await expect(portraits(page)).toHaveCount(5);
  expect(readdirSync(at("loras/Added"))).toEqual(["clara.safetensors"]);
  await add.click();
  await dialog.getByRole("button", { name: "A LoRA file" }).click();
  await dialog.getByLabel("LoRA file").setInputFiles(at("clara.safetensors")); // the same one again
  await expect(dialog).toHaveCount(0);
  await expect(portraits(page)).toHaveCount(5);

  await add.click();
  await dialog.getByRole("button", { name: "From Civitai" }).click();
  await dialog.getByLabel("Address of the LoRA").fill("https://civitai.com/models/14");
  await dialog.getByRole("button", { name: "Look it up" }).click();
  await expect(dialog.getByText("nuriaword")).toBeVisible();
  await expect(dialog.getByText("27, from Spain")).toBeVisible();
  await shot(page, "women-add");
  await agree();
  await dialog.getByRole("button", { name: "Download and add" }).click();
  await expect(portraits(page)).toHaveCount(6);
  await expect(generate(page)).toBeEnabled({ timeout: 15_000 });
  await expectLoaded(page.getByRole("button", { name: "Select Nuria" }).locator("img"));
  await generate(page).click();
  await expect.poll(() => calls().at(-1)).toContain("nuriaword, A photorealistic");
});

test("edits a profile, opens her gallery, and removes her without losing a file", async ({ page }) => {
  await open(page);
  const card = portraits(page).filter({ hasText: "Alina" });
  await card.getByRole("button", { name: "View gallery: Alina" }).click();
  const gallery = page.getByRole("dialog", { name: "alina" });
  await expect(gallery).toBeVisible();
  await gallery.getByRole("button", { name: "Close", exact: true }).click();
  await card.getByRole("button", { name: "Edit profile: Alina" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit Alina" });
  await dialog.getByLabel("Name").fill("Alina Ruiz");
  await dialog.getByLabel("LoRA strength").fill("0.9");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("button", { name: "Select Alina Ruiz" })).toBeVisible();
  await page.getByRole("button", { name: "Generate Image: Alina Ruiz" }).click();
  await expect.poll(() => calls().at(-1)).toContain(":0.9>");
  await page.getByRole("button", { name: "Edit profile: Alina Ruiz" }).click();
  await page.getByRole("button", { name: "Remove from Women Studio" }).click();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(portraits(page)).toHaveCount(2);
  expect(readdirSync(at("loras")).filter((name) => name.endsWith(".safetensors"))).toHaveLength(4);
});

test("fits a phone and a small window", async ({ page }) => {
  for (const [width, height] of [[390, 844], [820, 1100], [1440, 900], [1920, 1080]]) {
    await page.setViewportSize({ width, height });
    await open(page);
    // The longest description of a look must not push anything out of the window.
    for (const [name, value] of [["Clothing", "Jeans and shirt"], ["Location", "Photography studio"], ["Expression", "Confident"], ["Pose", "Looking at camera"], ["Camera", "Professional portrait"], ["Lighting", "Night photography"]]) await settings(page).getByLabel(name, { exact: true }).selectOption(value);
    await settings(page).getByRole("button", { name: /Save Favorite|Saved/ }).click();
    await settings(page).getByText("Advanced Settings").click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${width}`).toBeLessThanOrEqual(0);
    // The words on a portrait's buttons keep some room on both sides.
    const room = await portraits(page).getByRole("button", { name: /^(Generate Image|View gallery|Edit profile): / }).evaluateAll((buttons) => buttons.map((button) => {
      const words = document.createRange();
      words.selectNodeContents(button);
      return (button.clientWidth - words.getBoundingClientRect().width) / 2;
    }));
    expect(room).toHaveLength(9);
    expect(Math.min(...room), `${width}`).toBeGreaterThanOrEqual(4);
    await generate(page).scrollIntoViewIfNeeded();
    await expect(generate(page)).toBeInViewport();
    await shot(page, `women-${width}`);
  }
});

// The Prompt Gallery, with a stand-in for the vision model.

const openGallery = async (page: Page, cards = 6) => {
  await open(page);
  await page.getByRole("tab", { name: "Prompt Gallery" }).click();
  await expect(references(page)).toHaveCount(cards);
};
const references = (page: Page) => page.getByRole("list", { name: "Reference photographs" }).getByRole("listitem");
const reading = (page: Page) => page.getByRole("region", { name: "Reading photographs" });
const inUse = (page: Page) => settings(page).getByRole("group", { name: "Look in use" });

test.describe("with a vision model", () => {
  let ollama: FakeOllama;
  test.beforeEach(async () => {
    ollama = await new FakeOllama().start();
    await studio.stop("SIGTERM");
    studio.set({ AZULEJO_VISION: ollama.url });
    await studio.launch();
  });
  test.afterEach(() => ollama.stop());

  test("reads the photographs here, and makes another one with the look of a photograph, side by side", async ({ page }) => {
    await openGallery(page);
    await expectLoaded(references(page).first().getByRole("img"));
    await expect(references(page).first().getByText("Waiting to be read")).toBeVisible();
    await expect(references(page).first().getByRole("button", { name: "Use This Look" })).toBeDisabled();
    await reading(page).getByRole("button", { name: "Start" }).click();
    await expect(reading(page).getByText("All photographs are read")).toBeVisible({ timeout: 20_000 });
    await expect(reading(page).getByText("6 of 6, 100 %")).toBeVisible();
    await expect(page.getByRole("list", { name: "Reference photographs" }).getByText("Suggested from image")).toHaveCount(6);
    await shot(page, "prompt-gallery");

    // Carmen's photograph, with her own LoRA and trigger word.
    const hers = references(page).filter({ hasText: "Carmen" }).first();
    await hers.getByRole("button", { name: "Use This Look" }).click();
    await expect(page.getByRole("button", { name: "Select Carmen" })).toHaveAttribute("aria-pressed", "true");
    await expect(inUse(page)).toContainText("Look: Carmen");
    expect(calls()).toHaveLength(0); // nothing is made before it is asked for
    await settings(page).getByText("Advanced Settings").click();
    await expect(settings(page).getByLabel("Prompt", { exact: true })).toHaveValue(/^carmenword, A photorealistic half-body portrait of an adult woman, leaning on a railing.*wearing red satin dress, gold earrings/);
    await expect(settings(page).getByLabel("Size")).toHaveValue("3:4");
    await expect(settings(page).getByLabel("Clothing", { exact: true }).locator("option:checked")).toHaveText("From this look");
    await generate(page).click();
    await expectLoaded(stage(page).getByRole("button", { name: "Open full screen" }).getByRole("img"));
    await expectLoaded(stage(page).getByRole("figure", { name: "Reference" }).getByRole("img", { name: "Carmen" }));
    expect(calls()).toHaveLength(1);
    expect(calls()[0]).toContain("carmenword, A photorealistic half-body portrait");
    await shot(page, "prompt-side-by-side");

    // The same from the pictures of a LoRA in the Model Library. Nothing is made before it is asked for.
    await page.goto(studio.url);
    await page.getByRole("form").getByText("Local AI", { exact: true }).click();
    await page.getByRole("button", { name: "Manage LoRAs…" }).or(page.getByRole("button", { name: "Open Model Library" })).first().click();
    const library = page.getByRole("dialog", { name: "Model Library" });
    await library.getByRole("tab", { name: "Local LoRAs" }).click();
    await library.getByRole("button", { name: "View gallery of alina" }).click();
    const opened = page.getByRole("dialog", { name: "alina" });
    await expect(opened).toContainText("Suggested from image. Civitai has no prompt for this picture.");
    await expect(opened.getByRole("button", { name: "Copy prompt" })).toBeEnabled();
    await opened.getByRole("button", { name: "Use this look" }).click();
    await expect(page).toHaveURL(/\/women-studio$/);
    await expect(library).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Select Alina" })).toHaveAttribute("aria-pressed", "true");
    await expect(inUse(page)).toContainText("Look: Alina");
    expect(calls()).toHaveLength(1);

    // It is remembered, with its reference.
    await studio.stop();
    await studio.launch();
    await page.reload();
    await page.getByRole("button", { name: "Select Carmen" }).click();
    await expectLoaded(stage(page).getByRole("figure", { name: "Reference" }).getByRole("img"));
    await expect(inUse(page)).toBeVisible();
    await stage(page).getByRole("button", { name: "Hide the reference" }).click();
    await expect(stage(page).getByRole("figure", { name: "Reference" })).toHaveCount(0);
    await stage(page).getByRole("button", { name: "Generate 4 Variations" }).click();
    await expect(made(page, "Carmen")).toHaveCount(5);
    await expect.poll(() => calls().length, { timeout: 15_000 }).toBe(5);
    expect(new Set(calls().map((call) => /--seed\|(\d+)/.exec(call)![1])).size).toBe(5);
    expect(new Set(calls().map((call) => /\|-p\|([^|]*)/.exec(call)![1])).size).toBe(1);
  });

  test("keeps the chosen woman, and changes her, her clothes, place, pose and light", async ({ page }) => {
    await openGallery(page);
    await reading(page).getByRole("button", { name: "Start" }).click();
    await expect(reading(page).getByText("All photographs are read")).toBeVisible({ timeout: 20_000 });
    await page.getByLabel("Who to photograph").selectOption({ label: "Zoya" });
    await references(page).filter({ hasText: "Carmen" }).first().getByRole("button", { name: "Generate Similar" }).click();
    await expect(page.getByRole("button", { name: "Select Zoya" })).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => calls().length).toBe(1);
    expect(calls()[0]).toMatch(/\|-p\|A photorealistic half-body portrait.*red satin dress/);
    const { jobs } = (await (await fetch(`${studio.url}/api/jobs`)).json()) as JobList;
    expect(jobs[0].settings!.loras!.map(({ name }) => name)).toEqual(["zoya"]);
    expect(calls()[0]).not.toContain("carmenword");

    await settings(page).getByText("Advanced Settings").click();
    const prompt = settings(page).getByLabel("Prompt", { exact: true });
    const dialog = page.getByRole("dialog");
    for (const [button, choice, text] of [["Change Clothing", "Business suit", "tailored business suit"], ["Change Location", "Paris", "Haussmann"], ["Change Background", "City lights", "blurred city lights"], ["Change Pose", "Sitting", ", sitting,"], ["Change Lighting", "Night photography", "city lights"]]) {
      await settings(page).getByRole("button", { name: button }).click();
      await dialog.getByRole("button", { name: choice, exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await expect(prompt).toHaveValue(new RegExp(text));
    }
    await expect(prompt).not.toHaveValue(/red satin|balcony|railing/);
    await settings(page).getByRole("button", { name: "Change Woman" }).click();
    await dialog.getByRole("button", { name: "Carmen" }).click();
    await expect(page.getByRole("button", { name: "Select Carmen" })).toHaveAttribute("aria-pressed", "true");
    await settings(page).getByText("Advanced Settings").click();
    await expect(prompt).toHaveValue(/^carmenword, .*tailored business suit.*Haussmann/);
    await inUse(page).getByRole("button", { name: "Undo" }).click();
    await expect(prompt).toHaveValue(/^carmenword, .*elegant casual clothing/);
  });
});

test("edits, finds, saves and reuses prompts, and has the 20 presets", async ({ page }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await openGallery(page);
  await expect(reading(page).getByRole("button", { name: "Start" })).toBeVisible();
  const presets = page.getByRole("region", { name: "Professional presets" });
  await expect(presets.getByRole("listitem")).toHaveCount(20);
  const seville = presets.getByRole("listitem").filter({ hasText: "Seville Golden Hour" });
  await seville.getByRole("button", { name: "Copy Prompt" }).click();
  await expect(seville.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^A hyperrealistic editorial photograph of an adult woman walking beside the canal/);

  await expect(seville.getByText("832 × 1216, 30 steps, CFG 6.5, LoRA 0.70")).toBeVisible();
  await expect(seville.getByText("Avoids: Blurry, low resolution, distorted anatomy")).toBeVisible();

  // The user's own words for a photograph that had none.
  await references(page).filter({ hasText: "Alina" }).first().getByRole("button", { name: "Edit Prompt" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Prompt of this look").fill("reading a letter in a quiet library");
  await dialog.getByRole("button", { name: "Save Prompt" }).click();
  await expect(dialog.getByText("Saved.")).toBeVisible();
  await dialog.getByRole("button", { name: "Save as Template" }).click();
  await expect(dialog.getByLabel("Name of the template")).toHaveValue("Alina template");
  await dialog.getByLabel("Name of the template").fill("Library");
  await dialog.getByRole("button", { name: "Rename" }).click();
  await expect(dialog.getByRole("heading", { name: "Library" })).toBeVisible();
  await dialog.getByRole("button", { name: "Duplicate" }).click();
  await expect(dialog.getByRole("heading", { name: "Library (copy)" })).toBeVisible();
  await dialog.getByRole("button", { name: "Delete Template" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete", exact: true }).click();
  await expect(references(page)).toHaveCount(7);
  await references(page).filter({ has: page.getByRole("heading", { name: "Library" }) }).getByRole("button", { name: "Add to Favorites" }).click();
  await page.getByRole("button", { name: /^[♡♥] Favorites$/ }).click();
  await expect(references(page)).toHaveCount(1);
  await page.getByRole("button", { name: "Show all" }).click();
  await page.getByLabel("Search prompts").fill("letter library");
  await expect(references(page)).toHaveCount(2);
  await page.getByLabel("Kind of prompt").selectOption("My templates");
  await expect(references(page)).toHaveCount(1);

  // Still there after a restart, and used from there.
  await studio.stop();
  await studio.launch();
  await openGallery(page, 7);
  await references(page).filter({ has: page.getByRole("heading", { name: "Library" }) }).getByRole("button", { name: "Use This Look" }).click();
  await generate(page).click();
  await expect.poll(() => calls().at(-1)).toContain("|-p|reading a letter in a quiet library");
  await expect(made(page, "Alina").getByRole("button", { name: "Show Automatic" })).toHaveCount(1);
  await settings(page).getByRole("button", { name: "Save as Template" }).click();
  await dialog.getByLabel("Name").fill("From the studio");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("tab", { name: "Prompt Gallery" }).click();
  await expect(references(page).filter({ hasText: "From the studio" })).toHaveCount(1);
  await references(page).filter({ hasText: "Carmen" }).first().getByRole("button", { name: "Full screen: Carmen" }).click();
  const viewer = page.getByRole("dialog", { name: "Reference photographs, full screen" });
  await expectLoaded(viewer.getByRole("img"));
  await viewer.getByRole("button", { name: "Close" }).click();
});

const TABLE = `| Civitai model ID | Profile | Title | Preferred ratio | Positive image prompt |
| --- | --- | --- | --- | --- |
| 11 | alina | Clay studio | 4:5 | An adult woman in a cream linen shirt turns toward an open door. Soft light, 50 mm lens. |
| 12 | alina | Night tram | 3:2 | An adult woman in a mustard raincoat sits by a tram window at dusk. |
| 77 | nobody | Snow | 1:1 | An adult woman wearing a grey wool coat waits in the snow. |`;

test("imports looks from a table once, and photographs another woman with one", async ({ page }) => {
  await openGallery(page);
  const looks = page.getByRole("list", { name: "Portrait looks" }).getByRole("listitem");
  const dialog = page.getByRole("dialog");
  for (const answer of ["3 looks added.", "0 looks added. 3 looks were there already, and stayed as they are."]) {
    await page.getByRole("button", { name: "Import looks…" }).click();
    await dialog.getByLabel("Table of looks").fill(TABLE);
    await dialog.getByRole("button", { name: "Import", exact: true }).click();
    await expect(dialog.getByText(answer)).toBeVisible();
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(looks).toHaveCount(3);
  }
  await expect(page.getByRole("heading", { name: "3 Portrait Looks" })).toBeVisible();
  // By the number of the model, although the table calls both the same.
  await expect(looks.nth(0)).toContainText("Character reference: Alina");
  await expect(looks.nth(0)).toContainText("Portrait 4:5");
  await expect(looks.nth(0)).toContainText("Creative preset");
  await expect(looks.nth(1)).toContainText("For Carmen");
  await expect(looks.nth(2)).toContainText("Unassigned");
  await looks.nth(0).getByRole("button", { name: "Add to Favorites" }).click();
  await shot(page, "portrait-looks");

  // Nobody is selected, so the look brings its own woman. Nothing is made yet.
  await looks.nth(0).getByRole("button", { name: "Use This Look" }).click();
  await expect(page.getByRole("button", { name: "Select Alina" })).toHaveAttribute("aria-pressed", "true");
  // Whoever is selected stays.
  await page.getByRole("button", { name: "Select Carmen" }).click();
  await page.getByRole("tab", { name: "Prompt Gallery" }).click();
  await page.getByLabel("Search prompts").fill("linen door");
  await expect(looks).toHaveCount(1);
  await looks.getByRole("button", { name: "Use This Look" }).click();
  await expect(page.getByRole("button", { name: "Select Carmen" })).toHaveAttribute("aria-pressed", "true");
  await settings(page).getByText("Advanced Settings").click();
  await expect(settings(page).getByLabel("Prompt", { exact: true })).toHaveValue("carmenword, An adult woman in a cream linen shirt turns toward an open door. Soft light, 50 mm lens.");
  await expect(settings(page).getByLabel("Size").locator("option:checked")).toHaveText("896 × 1152 (3:4)");
  expect(calls()).toHaveLength(0);
  await generate(page).dblclick();
  await expect(made(page, "Carmen").getByRole("button", { name: "Show Automatic" })).toHaveCount(1);
  expect(calls()).toHaveLength(1);
  const { jobs } = (await (await fetch(`${studio.url}/api/jobs`)).json()) as JobList;
  expect(jobs[0].settings!.loras!.map(({ name }) => name)).toEqual(["carmen"]);

  // After a restart everything is there, and the photograph is now the look's picture.
  await studio.stop();
  await studio.launch();
  await openGallery(page, 7);
  await expect(looks).toHaveCount(3);
  await expect(looks.nth(0).getByRole("button", { name: "♥ Favorite" })).toBeVisible();
  await expectLoaded(looks.nth(0).getByRole("button", { name: "Full screen: Clay studio" }).getByRole("img"));
});

test("the gallery fits a phone and a small window", async ({ page }) => {
  for (const [width, height] of [[390, 844], [820, 1100], [1440, 900], [1920, 1080]]) {
    await page.setViewportSize({ width, height });
    await openGallery(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${width}`).toBeLessThanOrEqual(0);
    const cut = await page.locator("main button, main select").evaluateAll((all) => all.filter((each) => each.tagName === "BUTTON" && each.scrollWidth > each.clientWidth + 1).map((each) => each.textContent));
    expect(cut, `${width}`).toEqual([]);
    await references(page).first().getByRole("button", { name: "Edit Prompt" }).click();
    expect(await page.getByRole("dialog").evaluate((dialog) => dialog.scrollWidth - dialog.clientWidth), `${width}`).toBeLessThanOrEqual(0);
    await page.keyboard.press("Escape");
    await shot(page, `prompt-gallery-${width}`);
  }
});

test("Choose LoRAs: a click on a photograph sets everything, and only Generate Image makes a picture", async ({ page }) => {
  await page.goto(studio.url);
  const picker = page.getByRole("dialog", { name: "Choose LoRAs" });
  const chosen = picker.getByRole("complementary", { name: "Selected LoRAs" });
  const by = (name: string) => picker.getByRole("button", { name: `Select ${name} by its picture` });
  const make = picker.getByRole("button", { name: "Generate Image", exact: true });
  const show = async () => {
    await page.getByRole("form").getByText("Local AI", { exact: true }).click();
    await page.getByRole("button", { name: "Add LoRAs…" }).click();
  };
  await show();
  await expect(picker.getByText("4 unique characters from 4 LoRA files. 3 women and 1 other")).toBeVisible();
  await expect(make).toBeDisabled();
  await by("carmen").click();
  await expect(by("carmen")).toHaveAttribute("aria-pressed", "true");
  await by("carmen").click();
  await expect(chosen.getByText("0 of 8")).toBeVisible(); // a second click takes her out again
  await by("carmen").click();
  await expect(chosen.getByText("1 of 8")).toBeVisible();
  await chosen.getByRole("slider", { name: "Strength of carmen" }).fill("0.65");
  await shot(page, "one-click");

  // Every part is in reach, on every width.
  for (const width of [390, 820, 1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await picker.evaluate((dialog) => [dialog, ...dialog.querySelectorAll("*")].filter((each) => each.scrollWidth > each.clientWidth + 1 && ["auto", "scroll"].includes(getComputedStyle(each).overflowX)).map((each) => `${each.tagName} ${each.className} ${each.scrollWidth}>${each.clientWidth}`))).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expect(make).toBeInViewport();
    expect((await picker.getByRole("region", { name: "LoRAs to choose from" }).boundingBox())!.y).toBeLessThan(300); // the photographs get the room
    expect(await picker.getByRole("list", { name: "Characters", exact: true }).evaluate((list) => getComputedStyle(list).gridTemplateColumns.split(" ").length)).toBe({ 390: 2, 820: 3, 1280: 4, 1440: 4, 1920: 5 }[width]);
    const portrait = (await by("carmen").boundingBox())!;
    expect(portrait.width / portrait.height).toBeCloseTo(3 / 4, 1);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  expect(calls()).toHaveLength(0);
  expect(studio.stored().rows).toBe(0);

  await make.click();
  await expect(picker).toHaveCount(0);
  await expect.poll(() => studio.stored().rows).toBe(1);
  await expect.poll(() => calls().length).toBe(1);
  expect(calls()[0]).toContain("carmenword");
  expect(calls()[0]).toContain("RealVisXL");
  expect(calls()[0].match(/<lora:[^>]*>/g)).toEqual([expect.stringMatching(/:0\.65>$/)]);
  const [job] = ((await (await fetch(`${studio.url}/api/jobs`)).json()) as JobList).jobs;
  expect(job.settings!.loras!.map(({ name }) => name)).toEqual(["carmen"]);
  await expect.poll(async () => ((await (await fetch(`${studio.url}/api/jobs`)).json()) as JobList).jobs.map(({ status }) => status)).toEqual(["completed"]);
  await expect(page.getByRole("form").getByRole("button", { name: "Add LoRAs…" })).toBeVisible(); // the picture appears here
  await expectLoaded(page.getByRole("img", { name: /carmenword/ }).first());

  // Her strength is remembered. Two women are two LoRAs, never one of them twice.
  await studio.stop();
  await studio.launch();
  await page.reload();
  await show();
  if (await chosen.getByRole("button", { name: "Clear All" }).isVisible()) await chosen.getByRole("button", { name: "Clear All" }).click();
  await expect(picker.getByRole("slider", { name: "carmen strength" })).toHaveValue("0.65");
  await by("carmen").click();
  await by("zoya").click();
  await expect(chosen.getByText("2 of 8")).toBeVisible();
  await expect(picker.getByText(/faces can mix/)).toBeVisible();
  // With an empty form, everything arrives there instead, and waits.
  await picker.getByRole("button", { name: "Apply to Image (2)" }).click();
  await expect(page.getByRole("form").getByRole("slider", { name: /^Strength of/ })).toHaveCount(2);
  await expect(page.getByRole("form").getByLabel("Prompt", { exact: true })).toHaveValue(/two distinct adult women/);
  expect(studio.stored().rows).toBe(1);
});
