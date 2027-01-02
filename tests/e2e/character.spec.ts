import type { Locator, Page } from "@playwright/test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { JobList } from "../../src/lib/jobs";
import type { WomenState } from "../../src/lib/women";
import { fakeCheckpoint, TENSORS } from "../support/fakeCheckpoint";
import { fakeEngine } from "../support/fakeEngine";
import { expect, expectLoaded, StudioServer, test } from "./studio";

// The window "Create a Woman": every attribute, the buttons, the prompt and the pictures, with a stand-in for the engine.

let root: string;
let studio: StudioServer;
const at = (...parts: string[]) => path.join(root, ...parts);
const calls = () => { try { return readFileSync(at("engine/calls"), "utf8").trim().split("\n"); } catch { return []; } };
const get = async <T>(url: string) => (await (await fetch(`${studio.url}${url}`)).json()) as T;
const women = async () => (await get<WomenState>("/api/women")).women;

test.setTimeout(60_000);
test.use({ actionTimeout: 6000 });
test.beforeEach(async () => {
  root = mkdtempSync(path.join(tmpdir(), "azulejo character "));
  for (const folder of ["loras", "training"]) mkdirSync(at(folder));
  fakeCheckpoint(at("models/RealVisXL_V5.0_fp16.safetensors"), TENSORS.sdxl);
  studio = await StudioServer.start({ HOME: root, AZULEJO_ENGINE_DIR: fakeEngine(at("engine")), AZULEJO_LORA_FOLDER: at("loras"), AZULEJO_MODEL_FOLDER: at("models"), AZULEJO_TRAINING_FOLDER: at("training"), CIVITAI_API_KEY: "", HF_TOKEN: "" });
  const post = (body: object, method: string) => fetch(`${studio.url}/api/local/scan`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  await post({}, "POST");
  await expect.poll(async () => (await get<{ found: unknown[] | null }>("/api/local")).found?.length).toBe(1);
  await post({ id: (await get<{ found: { id: number }[] }>("/api/local")).found[0].id }, "PUT");
});
test.afterEach(async () => {
  await studio.dispose();
  rmSync(root, { recursive: true, force: true });
});

const open = async (page: Page) => {
  await page.goto(`${studio.url}/women-studio`);
  await page.getByRole("button", { name: "+ Add Another Woman" }).click();
  const dialog = page.getByRole("dialog", { name: "Create a Woman" });
  await expect(dialog).toBeVisible();
  return dialog;
};
const box = (dialog: Locator, name: string) => dialog.getByRole("combobox", { name, exact: true });
const text = (dialog: Locator, name: string) => dialog.getByRole("textbox", { name, exact: true });
const press = (dialog: Locator, name: string) => dialog.getByRole("button", { name, exact: true }).click();
const choose = async (dialog: Locator, field: string, typed: string, option: RegExp) => {
  await box(dialog, field).fill(typed);
  await dialog.getByRole("option", { name: option }).first().click();
};
const pick = (dialog: Locator, field: string, option: string) => dialog.getByRole("button", { name: `${field}: ${option}`, exact: true }).click();
const chosen = async (dialog: Locator, field: string) => ((await dialog.getByRole("group", { name: field, exact: true }).locator("button[aria-pressed=true]").getAttribute("aria-label")) ?? "").replace(`${field}: `, "");
const shot = async (page: Page, name: string) => void (process.env.AZULEJO_SHOTS && (await page.screenshot({ path: path.join(process.env.AZULEJO_SHOTS, `${name}.png`) })));

test("one nationality suggests the names, the place and the language, and all of them follow a change", async ({ page }) => {
  const dialog = await open(page);
  for (const each of ["Identity and Origin", "Physical Characteristics", "Face and Eyes", "Hair", "Skin and Complexion", "Expression and Personality", "Image Preview"]) await expect(dialog.getByRole("heading", { name: each, exact: true })).toBeVisible();
  await expect(dialog.getByText("Advanced Settings")).toBeVisible();
  const ALL = [["Spanish", "Spain", "Spanish"], ["Mexican", "Mexico", "Spanish"], ["Brazilian", "Brazil", "Portuguese"], ["Japanese", "Japan", "Japanese"], ["Chinese", "China", ""], ["Indian", "India", "Hindi"], ["Nigerian", "Nigeria", "English"], ["Kenyan", "Kenya", "Swahili"], ["Egyptian", "Egypt", "Arabic"], ["Moroccan", "Morocco", "Arabic"], ["Swedish", "Sweden", "Swedish"], ["Polish", "Poland", "Polish"], ["Ukrainian", "Ukraine", "Ukrainian"], ["Turkish", "Turkey", "Turkish"], ["Iranian", "Iran", "Persian"], ["French", "France", "French"], ["German", "Germany", "German"], ["Italian", "Italy", "Italian"], ["American", "United States", "English"], ["Australian", "Australia", "English"], ["Vietnamese", "Vietnam", "Vietnamese"], ["Ethiopian", "Ethiopia", "Amharic"], ["Peruvian", "Peru", "Spanish"], ["Icelandic", "Iceland", "Icelandic"], ["South Korean", "South Korea", "Korean"], ["Filipino", "Philippines", "Filipino"]];
  for (const [people, country, language] of ALL) {
    await box(dialog, "Nationality").fill(people);
    await page.keyboard.press("Enter");
    await expect(box(dialog, "Nationality")).toHaveValue(new RegExp(people));
    await expect(box(dialog, "Country of origin")).toHaveValue(new RegExp(country));
    if (language) await expect(box(dialog, "Native language")).toHaveValue(language);
    const [first, last, full] = await Promise.all(["First name", "Last name", "Full name"].map((each) => text(dialog, each).inputValue()));
    expect([first, last].every((each) => each.length > 1 && full.includes(each)), `${people}: ${full}`).toBe(true);
    for (const each of ["Region of origin", "City of origin"]) expect(await box(dialog, each).inputValue(), people).not.toBe("");
  }
  // Country, region and city stay one place.
  await choose(dialog, "Nationality", "spanish", /Spanish/);
  await choose(dialog, "Country of origin", "japan", /Japan/);
  await choose(dialog, "Region of origin", "hokk", /Hokkaido/);
  await expect(box(dialog, "City of origin")).toHaveValue("Sapporo");
  await expect(box(dialog, "Native language")).toHaveValue("Spanish"); // she moved, and still grew up with it
  await choose(dialog, "Native language", "basq", /Basque/);

  // Both parts of her name make the full one, and the other way round.
  await text(dialog, "First name").fill("María del Mar");
  await text(dialog, "Last name").fill("Ruiz Peña");
  await expect(text(dialog, "Full name")).toHaveValue("María del Mar Ruiz Peña");
  await text(dialog, "Full name").fill("Alba Navarro");
  await expect(text(dialog, "First name")).toHaveValue("Alba");
  await expect(text(dialog, "Last name")).toHaveValue("Navarro");
  await shot(page, "character-identity");

  await press(dialog, "Save Woman");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Select Alba Navarro" })).toHaveAttribute("aria-pressed", "true"); // chosen by itself
  expect((await women()).find(({ name }) => name === "Alba Navarro")!.profile).toMatchObject({ language: "Basque", country: "JP", region: "Hokkaido", city: "Sapporo" });
  expect(calls()).toEqual([]);
});

test("every attribute can be chosen, locked and made up again, and stays after a restart", async ({ page }) => {
  const dialog = await open(page);
  const LISTS: [string, string][] = [["Body type", "Athletic"], ["Body proportions", "Long legs"], ["Posture", "Upright"], ["Face shape", "Oval"], ["Eyebrows", "Arched"], ["Lips", "Full"], ["Eye shape", "Almond"], ["Nose shape", "Button"], ["Cheekbones", "High"], ["Jawline", "Defined"], ["Freckles", "Subtle"], ["Dimples", "In her cheeks"], ["Beauty marks", "Above her lip"], ["Hair length", "Long"], ["Hair texture", "Silky"], ["Hair volume", "Full"], ["Highlights", "Caramel"], ["Parting", "Left side"], ["Skin tone", "A little deeper"], ["Undertone", "Warm"], ["Skin texture", "Visible pores"], ["Complexion", "Radiant"], ["Natural skin details", "Small imperfections"], ["Makeup", "Natural"], ["Gaze direction", "Into the distance"], ["Head position", "Tilted"]];
  const CARDS: [string, string][] = [["Hair color", "Dark brown"], ["Hairstyle", "Wavy"], ["Eye color", "Hazel"], ["Skin color", "Olive"], ["Facial expression", "Gentle smile"]];
  for (const years of ["40", "28"]) await dialog.getByRole("slider", { name: "Age slider" }).fill(years);
  for (const height of ["180", "168"]) {
    await dialog.getByRole("spinbutton", { name: "Height" }).fill(height);
    await dialog.getByRole("spinbutton", { name: "Height" }).press("Enter");
  }
  // Another one first, so that every choice is a change.
  for (const [field, option] of CARDS) { await dialog.getByRole("group", { name: field, exact: true }).locator("button[aria-pressed=false]").nth(1).click(); await pick(dialog, field, option); }
  const put = async ([field, option]: [string, string]) => {
    const other = await box(dialog, field).evaluate((list: HTMLSelectElement, wanted) => [...list.options].find(({ value, text }) => value !== "auto" && text !== wanted)!.value, option);
    await box(dialog, field).selectOption(other);
    await box(dialog, field).selectOption(option);
  };
  for (const each of LISTS) await put(each);
  for (const each of ["Warm", "Creative"]) await dialog.getByRole("group", { name: "Personality", exact: true }).getByRole("button", { name: each, exact: true }).click();
  await choose(dialog, "Occupation", "archi", /Architect/);
  const prompt = dialog.getByRole("textbox", { name: "Positive prompt" });
  await dialog.getByText("Advanced Settings").click();
  await box(dialog, "Camera").selectOption("Close-up");
  for (const each of ["28-year-old", "hazel eyes", "long wavy dark brown hair", "athletic", "small button nose", "high cheekbones", "subtle freckles", "dimples in the cheeks", "caramel highlights", "warm golden undertone", "subtle gentle smile", "gazing into the distance", "head slightly tilted", "architect"]) await expect(prompt).toHaveValue(new RegExp(each));
  await expect(prompt).not.toHaveValue(/looking at the camera/);
  const same = async (where: Locator) => {
    for (const [field, option] of LISTS) expect(await box(where, field).evaluate((each: HTMLSelectElement) => each.selectedOptions[0].text), field).toBe(option);
    for (const [field, option] of CARDS) expect(await chosen(where, field), field).toBe(option);
  };
  await same(dialog);
  // What was filled in by hand stays, whatever is pressed.
  const name = await text(dialog, "Full name").inputValue();
  for (const each of ["Generate Complete Profile", "Surprise Me", "Randomize Location"]) await press(dialog, each);
  await same(dialog);
  await expect(dialog.getByRole("slider", { name: "Age slider" })).toHaveValue("28");
  expect(await text(dialog, "Full name").inputValue()).not.toBe(name);

  // A button for one thing changes that, except for what is locked.
  await dialog.getByRole("button", { name: "Lock Hairstyle" }).click();
  await dialog.getByRole("button", { name: "Lock Gaze direction" }).click();
  const before = await chosen(dialog, "Facial expression");
  for (const each of ["Hair length", "Hair texture", "Hair volume", "Highlights", "Parting"]) await dialog.getByRole("button", { name: `Lock ${each}`, exact: true }).click();
  await expect(dialog.getByRole("button", { name: "Randomize Hairstyle" })).toBeDisabled();
  for (const each of ["Hair length", "Hair texture", "Hair volume", "Highlights", "Parting"]) await dialog.getByRole("button", { name: `Lock ${each}`, exact: true }).click(); // and free again
  await dialog.getByRole("button", { name: "Lock Facial expression" }).click();
  await press(dialog, "Randomize Expression");
  expect([await chosen(dialog, "Facial expression"), await chosen(dialog, "Hairstyle")]).toEqual([before, "Wavy"]);
  await box(dialog, "Head position").selectOption("Tilted");
  for (let count = 0; count < 3; count++) await press(dialog, "Randomize Hairstyle");
  for (const each of LISTS.filter(([field]) => /^(Hair |Highlights|Parting)/.test(field))) await put(each); // chance may have chosen the same
  await same(dialog);

  // Hair that short can't be tied, and the form says so instead of changing a lock.
  await pick(dialog, "Hairstyle", "Bun");
  await box(dialog, "Hair length").selectOption("Very short");
  await expect(dialog.getByText("Hair this short can’t be tied, so her picture shows it straight.")).toBeVisible();
  await expect(prompt).not.toHaveValue(/bun/);
  await pick(dialog, "Hairstyle", "Wavy");
  await box(dialog, "Hair length").selectOption("Long");
  await text(dialog, "Full name").fill("Alba Navarro");
  await press(dialog, "Save Woman");
  await expect(dialog).toHaveCount(0);

  await studio.stop();
  await studio.launch();
  await page.reload();
  await page.getByRole("button", { name: "Edit profile: Alba Navarro" }).click();
  const edit = page.getByRole("dialog", { name: "Edit Alba Navarro" });
  await same(edit);
  await expect(edit.getByRole("group", { name: "Personality", exact: true }).locator("button[aria-pressed=true]")).toHaveText(["Warm", "Creative"]);
  await expect(box(edit, "Occupation")).toHaveValue("Architect");
  await box(edit, "Nose shape").selectOption("Aquiline");
  await press(edit, "Save Changes");
  await expect(edit).toHaveCount(0);
  const [alba, ...others] = await women();
  expect([alba.profile!.details.nose, alba.profile!.details.dimples, others.length]).toEqual(["aquiline", "cheeks", 0]);
});

test("a seed repeats suggestions, and Reset Form begins again", async ({ page }) => {
  const dialog = await open(page);
  await dialog.getByText("Advanced Settings").click();
  const seed = dialog.getByRole("spinbutton", { name: "Seed for suggestions" });
  const preview = dialog.getByRole("group", { name: "Character preview" });
  await seed.fill("2027");
  await press(dialog, "Randomize All");
  const first = await preview.innerText();
  await press(dialog, "Surprise Me");
  expect(await preview.innerText()).not.toBe(first);
  await press(dialog, "Randomize All");
  const again = await preview.innerText();
  await press(dialog, "Randomize All");
  expect(await preview.innerText()).toBe(again);
  await seed.fill("2028");
  await press(dialog, "Randomize All");
  expect(await preview.innerText()).not.toBe(again);
  await dialog.getByRole("button", { name: "Lock Height" }).click();
  await press(dialog, "Reset Form");
  await expect(dialog.getByRole("button", { name: "Lock Height" })).toHaveAttribute("aria-pressed", "false");
  await expect(seed).toHaveValue("");
  await expect(box(dialog, "Nationality")).toHaveValue(/Spanish/);
  expect(calls()).toEqual([]);
});

test("the prompt follows the choices, and one's own words stay in it", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: studio.url });
  const dialog = await open(page);
  const [positive, negative, custom] = ["Positive prompt", "Negative prompt", "Custom instructions"].map((name) => dialog.getByRole("textbox", { name }));
  const restore = dialog.getByRole("button", { name: "Restore Generated Prompt" });
  await expect(restore).toBeDisabled();
  await expect(negative).toHaveValue(/child, teenager, underage/);
  await pick(dialog, "Hair color", "Black");
  await positive.fill((await positive.inputValue()).replace("realistic skin texture", "a yellow tram behind her"));
  await pick(dialog, "Hair color", "Red");
  await expect(positive).toHaveValue(/copper red hair.*a yellow tram behind her/);
  await custom.fill("light rain");
  await expect(positive).toHaveValue(/a yellow tram behind her.*light rain\.$/);
  await press(dialog, "Improve Prompt");
  await expect(positive).toHaveValue(/subtle catchlights in the eyes/);
  await negative.fill("umbrellas");
  await pick(dialog, "Eye color", "Green");
  await expect(negative).toHaveValue("umbrellas");
  await press(dialog, "Copy Prompt");
  await expect(dialog.getByText("The prompt is copied.")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await positive.inputValue());
  await restore.click();
  await expect(positive).not.toHaveValue(/yellow tram/);
  await expect(positive).toHaveValue(/copper red hair/);
  await expect(positive).toHaveValue(/light rain/); // her own instructions are a choice of their own
  await expect(negative).toHaveValue(/child, teenager, underage/);

  // All of it is saved with her.
  await positive.fill((await positive.inputValue()).replace("light rain", "light rain, a red umbrella"));
  await text(dialog, "Full name").fill("Rosa Vidal");
  await press(dialog, "Save Woman");
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await page.getByRole("button", { name: "Edit profile: Rosa Vidal" }).click();
  const edit = page.getByRole("dialog", { name: "Edit Rosa Vidal" });
  await expect(edit.getByRole("textbox", { name: "Positive prompt" })).toHaveValue(/a red umbrella/);
  await expect(edit.getByRole("textbox", { name: "Custom instructions" })).toHaveValue("light rain");
});

test("a portrait, all of her, four variations, a comparison, and the one that is her", async ({ page }) => {
  const dialog = await open(page);
  const pictures = dialog.getByRole("list", { name: /^Photographs of/ }).getByRole("listitem");
  const done = (count: number) => expect.poll(async () => (await get<JobList>("/api/jobs")).jobs.filter(({ status }) => status === "completed").length, { timeout: 20_000 }).toBe(count);
  await text(dialog, "Full name").fill("Nora Vidal");
  await expect(dialog.getByRole("button", { name: "Regenerate Image" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Compare Variations" })).toBeDisabled();
  await press(dialog, "Generate Portrait");
  await expectLoaded(dialog.getByRole("button", { name: "Open full screen" }).getByRole("img"));
  expect(calls()[0]).toMatch(/professional portrait of.*\|--steps\|30\|/);
  await press(dialog, "Generate Full Body");
  await done(2);
  expect(calls()[1]).toMatch(/full-body photograph, head to toe.*feet and shoes on the floor visible.*\|-W\|768\|-H\|1344\|/);
  expect(calls()[0]).toMatch(/\|-W\|832\|-H\|1216\|/); // only all of her is taller
  await press(dialog, "Regenerate Image");
  await done(3);
  expect(calls()[2]).toMatch(/full-body photograph, head to toe/); // the same kind once more
  await press(dialog, "Generate 4 Variations");
  await done(7);
  await expect(pictures.locator("img")).toHaveCount(7); // the page knows that all of them are ready
  const jobs = (await get<JobList>("/api/jobs")).jobs;
  expect(new Set(jobs.map(({ settings }) => settings!.face!.seed)).size).toBe(1); // one face
  expect(new Set(jobs.map(({ settings }) => settings!.face!.who)).size).toBe(1);
  expect(new Set(calls().map((call) => /--seed\|(\d+)/.exec(call)![1])).size).toBe(7); // seven pictures
  expect(jobs.every(({ mode }) => mode === "local")).toBe(true); // nothing costs anything

  await press(dialog, "Compare Variations");
  const compare = page.getByRole("dialog", { name: "Compare Variations" });
  await expect(compare.getByRole("img")).toHaveCount(4);
  await compare.getByRole("button", { name: "Select variation 2 as profile image" }).click();
  await expect(compare.getByRole("button", { name: "Select variation 2 as profile image" })).toHaveAttribute("aria-pressed", "true");
  await shot(page, "character-compare");
  await compare.getByRole("button", { name: "Done" }).click();
  await expect(compare).toHaveCount(0);
  await expect(dialog).toBeVisible(); // only the one on top closes
  await expect(pictures.nth(1)).toContainText("Profile");
  await press(dialog, "Save Woman");
  await expect(dialog).toHaveCount(0);
  const [nora] = await women();
  expect(nora).toMatchObject({ name: "Nora Vidal", images: 7, portrait: { job: jobs[1].id }, cover: expect.stringContaining("/api/women/photo") });

  // Later another one, from the same window.
  await page.getByRole("button", { name: "Edit profile: Nora Vidal" }).click();
  const edit = page.getByRole("dialog", { name: "Edit Nora Vidal" });
  await edit.getByRole("list", { name: /^Photographs of/ }).getByRole("listitem").nth(4).getByRole("button").click();
  await press(edit, "Select Profile Image");
  await press(edit, "Save Changes");
  await expect(edit).toHaveCount(0);
  expect((await women())[0].portrait!.job).toBe(jobs[4].id);

  // Her pictures become a dataset for a LoRA, and nothing is trained by itself.
  await page.getByRole("button", { name: "Create a LoRA of Her" }).click();
  await expect(page.getByRole("dialog")).toContainText("Copies of her 7 newest pictures");
  await page.getByRole("button", { name: "Create Dataset" }).click();
  await expect(page).toHaveURL(/training/);
  const training = () => get<{ datasets: { name: string }[]; jobs: unknown[] }>("/api/training");
  const first = await training();
  expect([first.datasets.map(({ name }) => name), first.jobs]).toEqual([["Nora Vidal"], []]);
  // With more pictures it can be done again, and the first dataset stays.
  await page.goto(`${studio.url}/women-studio`);
  await page.getByRole("button", { name: "Create a LoRA of Her" }).click();
  await page.getByRole("button", { name: "Create Dataset" }).click();
  await expect.poll(async () => (await training()).datasets.map(({ name }) => name).sort()).toEqual(["Nora Vidal", "Nora Vidal 2"]);
});

test("pictures of one woman never become those of another", async ({ page }) => {
  const dialog = await open(page);
  const pictures = dialog.getByRole("list", { name: /^Photographs of/ }).getByRole("listitem");
  for (const button of ["Randomize All", "Reset Form"]) {
    await press(dialog, "Generate Portrait");
    await expect(pictures.locator("img")).toHaveCount(1);
    await press(dialog, button);
    await expect(pictures).toHaveCount(0);
  }
  await text(dialog, "Full name").fill("Olga Vidal");
  await press(dialog, "Save Woman");
  await expect(dialog).toHaveCount(0);
  expect(await women()).toMatchObject([{ name: "Olga Vidal", images: 0, cover: null }]);
  expect((await get<JobList>("/api/jobs")).jobs).toHaveLength(2); // both are still in the history
});

test("waiting pictures can be stopped, and Save and Generate makes one of whoever was saved", async ({ page }) => {
  const dialog = await open(page);
  writeFileSync(at("engine/hold"), ""); // the first one takes as long as it likes
  await press(dialog, "Generate 4 Variations");
  const stop = dialog.getByRole("button", { name: "Cancel Generation" });
  await expect(stop).toBeEnabled();
  await expect.poll(async () => (await get<JobList>("/api/jobs")).jobs.length).toBe(4);
  await expect(dialog.getByRole("list", { name: /^Photographs of/ }).getByRole("listitem")).toHaveCount(4);
  await stop.click();
  await expect.poll(async () => (await get<JobList>("/api/jobs")).jobs.filter(({ status }) => status === "queued" || status === "processing").length).toBe(0);
  expect((await get<JobList>("/api/jobs")).jobs.map(({ status }) => status)).toEqual(Array(4).fill("cancelled"));
  rmSync(at("engine/hold"));
  await text(dialog, "Full name").fill("Inés Mora");
  await press(dialog, "Save and Generate");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Select Inés Mora" })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => (await get<JobList>("/api/jobs")).jobs[0].status).toBe("completed");
  expect(await women()).toHaveLength(1);
});

for (const [name, width, height] of [["phone", 390, 844], ["tablet", 820, 1180], ["laptop", 1280, 800], ["large", 1920, 1080]] as const) {
  test(`every part of the window can be reached on a ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const broken: string[] = [];
    page.on("response", (response) => { if (response.status() >= 400) broken.push(response.url()); });
    const dialog = await open(page);
    for (const each of ["Physical Characteristics", "Face and Eyes", "Hair", "Skin and Complexion", "Expression and Personality"]) {
      const heading = dialog.getByRole("heading", { name: each, exact: true });
      if (name === "phone") await heading.click(); // folded there, one part after the other
      await expect(heading.locator("xpath=ancestor::details").locator("select, button").first()).toBeVisible();
      expect(await dialog.evaluate((all) => all.scrollWidth - all.clientWidth), each).toBeLessThanOrEqual(0);
    }
    await dialog.getByText("Advanced Settings").click();
    expect(await dialog.evaluate((all) => all.scrollWidth - all.clientWidth)).toBeLessThanOrEqual(0);
    for (const each of await dialog.getByRole("img").all()) await each.scrollIntoViewIfNeeded();
    for (const each of await dialog.getByRole("group", { name: /^(Hairstyle|Facial expression)$/ }).locator("img").all()) { await each.scrollIntoViewIfNeeded(); await expectLoaded(each); }
    for (const each of ["Save and Generate", "Save Woman", "Cancel"]) await expect(dialog.getByRole("button", { name: each, exact: true })).toBeInViewport();
    const [form, preview] = [await dialog.getByRole("heading", { name: "Identity and Origin" }).boundingBox(), await dialog.getByRole("heading", { name: "Image Preview" }).boundingBox()];
    expect(preview!.x > form!.x + 200).toBe(width >= 1024); // beside it, or below it
    expect(broken).toEqual([]);
    await shot(page, `character-${name}`);
  });
}
