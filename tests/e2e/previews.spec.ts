import type { Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { fakeCheckpoint, TENSORS } from "../support/fakeCheckpoint";
import { fakeEngine } from "../support/fakeEngine";
import { fakeLora, LORA } from "../support/fakeLora";
import { FakeCivitai } from "../support/fakeRemote";
import { fakeTrainer } from "../support/fakeTrainer";
import { expect, expectLoaded, prompt, StudioServer, test } from "./studio";

// Pictures of published LoRAs: from a stand-in for Civitai to the cards, the gallery and a dataset.

let root: string;
let studio: StudioServer;
let civitai: FakeCivitai;
const at = (...parts: string[]) => path.join(root, ...parts);
const environment = () => ({ HOME: root, AZULEJO_ENGINE_DIR: fakeEngine(at("engine")), AZULEJO_LORA_FOLDER: at("loras"), AZULEJO_MODEL_FOLDER: at("models"), AZULEJO_TRAINING_FOLDER: at("training"), AZULEJO_CIVITAI_URL: civitai.url, CIVITAI_API_KEY: "", HF_TOKEN: "" });

test.beforeEach(async () => {
  root = mkdtempSync(path.join(tmpdir(), "azulejo previews "));
  for (const folder of ["loras", "training"]) mkdirSync(at(folder));
  fakeCheckpoint(at("models/base xl.safetensors"), TENSORS.sdxl);
  fakeCheckpoint(at("models/old one.safetensors"));
  fakeTrainer(at("training"), { stepMs: 50 });
  const file = (name: string) => readFileSync(fakeLora(at("loras", `${name}.safetensors`), name, LORA.sdxl));
  const picture = (id: number, red: number, more = {}) => sharp({ create: { width: 90, height: 120, channels: 3, background: { r: red, g: 90, b: 160 } } }).png().toBuffer().then((bytes) => ({ id, bytes, ...more }));
  civitai = await new FakeCivitai().start();
  civitai.models = [
    { id: 11, name: "Blue Harbor", versions: [{ id: 111, name: "V1", baseModel: "SDXL 1.0", words: ["harborstyle"], files: [{ id: 1111, bytes: file("harbor") }], images: [await picture(1, 10, { prompt: "a harbor at dawn" }), await picture(2, 90), await picture(3, 170), await picture(4, 250, { by: "someone-else" })] }] },
    { id: 12, name: "Not Here", versions: [{ id: 121, name: "V1", files: [{ id: 1211, bytes: Buffer.from("elsewhere") }], images: [await picture(5, 40)] }] },
  ];
  file("private");
  studio = await StudioServer.start(environment());
});
test.afterEach(async () => {
  await studio.dispose();
  civitai.stop();
  rmSync(root, { recursive: true, force: true });
});

const library = (page: Page) => page.getByRole("dialog", { name: "Model Library" });
const gallery = (page: Page, name = "Blue Harbor") => page.getByRole("dialog", { name, exact: true });
const card = (page: Page, name: string) => library(page).getByRole("list", { name: "Local LoRAs" }).getByRole("listitem").filter({ hasText: name });
const shot = async (page: Page, name: string) => void (process.env.AZULEJO_SHOTS && (await page.screenshot({ path: path.join(process.env.AZULEJO_SHOTS, `${name}.png`) })));
async function open(page: Page) {
  await page.goto(studio.url);
  await page.getByRole("form").getByText("Local AI", { exact: true }).click();
  // The checkpoint is remembered from the second time on.
  const choose = page.getByRole("button", { name: "Open Model Library" });
  const add = page.getByRole("button", { name: "Manage LoRAs…" });
  await expect(choose.or(add)).toBeVisible();
  if (await choose.isVisible()) {
    await choose.click();
    await library(page).getByRole("button", { name: "Add and use base xl" }).click();
    await expect(library(page)).toHaveCount(0);
  }
  await page.getByRole("button", { name: "Manage LoRAs…" }).click();
  await library(page).getByRole("tab", { name: "Local LoRAs" }).click();
}
async function importAll(page: Page) {
  await library(page).getByRole("button", { name: "Import Civitai images" }).click();
  await library(page).getByLabel("Your Civitai name").fill("maker");
  await library(page).getByRole("button", { name: "Start importing" }).click();
  await expect(library(page).getByText(/2 models by maker, 4 of 4 pictures here/)).toBeVisible();
}

test("imports my pictures, and shows them on the matching LoRA and in a gallery", async ({ page }) => {
  await open(page);
  await expect(card(page, "harbor")).toBeVisible();
  expect(existsSync(at("loras/Previews"))).toBe(false); // looking changes nothing
  const weights = readdirSync(at("loras")).map((name) => createHash("sha256").update(readFileSync(at("loras", name))).digest("hex"));
  await importAll(page);

  const mine = card(page, "harbor");
  await expect(mine).toContainText("SDXL 1.0");
  await expect(mine).toContainText("Compatible with the chosen model");
  await expect(mine).toContainText("Trigger words: harborstyle");
  await expectLoaded(mine.locator("img"));
  await expect(card(page, "private").locator("img")).toHaveCount(0);
  await expect(mine.getByRole("link", { name: "Civitai page" })).toHaveAttribute("href", "https://civitai.com/models/11");
  await expect(library(page).getByRole("region", { name: "Published, but not here" })).toContainText("Not Here");
  // Someone nobody could be found for: the user says whom it shows, and it stays after a restart.
  await expect(library(page).getByText("1 of 2 LoRAs here shows its person’s photograph. 1 has no match")).toBeVisible();
  await expect(card(page, "private").getByText("No preview available")).toBeVisible();
  await card(page, "private").getByRole("button", { name: "Choose cover of private" }).click();
  await page.getByRole("button", { name: "Find Civitai preview" }).click();
  await expect(page.getByText("Civitai doesn’t know this file")).toBeVisible();
  await page.getByRole("dialog", { name: "Whom does private show?" }).getByRole("button", { name: "Blue Harbor" }).click();
  await expectLoaded(card(page, "private").locator("img"));
  await expect(card(page, "private")).toContainText("You chose this person");
  await expect(card(page, "private")).not.toContainText("harborstyle"); // it was trained with other words
  await card(page, "private").getByRole("button", { name: "Change whom private shows" }).click();
  await shot(page, "choose-cover");
  await page.getByRole("dialog", { name: "Whom does private show?" }).getByRole("button", { name: "It’s none of them" }).click();
  await expect(card(page, "private").locator("img")).toHaveCount(0);
  await shot(page, "previews-cards");
  for (const size of ["Small", "Large", "Medium"]) {
    await library(page).getByRole("button", { name: size, exact: true }).click();
    await expect(library(page).getByRole("button", { name: size, exact: true })).toHaveAttribute("aria-pressed", "true");
    for (const width of [390, 900, 1267]) {
      await page.setViewportSize({ width, height: 870 });
      expect(await library(page).getByRole("list", { name: "Local LoRAs" }).evaluate((list) => [...list.children].flatMap((card) => [...card.querySelectorAll("button, input, img, p")].filter((each) => !each.closest(".group img") && each.getBoundingClientRect().right > card.getBoundingClientRect().right + 1)).length)).toBe(0);
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(mine.getByRole("button", { name: "Use LoRA harbor" })).toBeVisible();
  expect(await library(page).evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth)).toBe(true);
  await page.setViewportSize({ width: 1440, height: 900 });

  // The gallery, with the keyboard and with the buttons.
  await mine.getByRole("button", { name: "Open the pictures of harbor" }).click();
  await expect(gallery(page).getByText("Picture 1 of 3")).toBeVisible();
  await expectLoaded(gallery(page).locator("[data-stage] img"));
  await expect(gallery(page).getByText("a harbor at dawn")).toBeVisible();
  await shot(page, "previews-gallery");
  await page.keyboard.press("ArrowRight");
  await expect(gallery(page).getByText("Picture 2 of 3")).toBeVisible();
  await expect(gallery(page).getByRole("button", { name: "Use prompt" })).toBeDisabled();
  await gallery(page).getByRole("button", { name: "Previous picture" }).click();
  await gallery(page).getByRole("button", { name: "Previous picture" }).click();
  await expect(gallery(page).getByText("Picture 3 of 3")).toBeVisible();
  const stage = gallery(page).locator("[data-stage]");
  await gallery(page).getByRole("button", { name: "Zoom in" }).click();
  await page.keyboard.press("+");
  await expect(gallery(page).getByRole("button", { name: "Fit to the window" })).toHaveText("200%");
  const box = (await stage.boundingBox())!;
  await page.mouse.move(box.x + 400, box.y + 400);
  await page.mouse.down();
  await page.mouse.move(box.x + 250, box.y + 300);
  await page.mouse.up();
  expect(await stage.evaluate(({ scrollLeft, scrollTop }) => [scrollLeft, scrollTop])).toEqual([150, 100]);
  await page.keyboard.press("0");
  await expect(gallery(page).getByRole("button", { name: "Fit to the window" })).toHaveText("Fit");

  // Another cover, which stays after another synchronization and a restart without Civitai.
  await gallery(page).getByRole("button", { name: "Set as cover" }).click();
  await expect(gallery(page).getByText("This is the cover now.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(gallery(page)).toHaveCount(0);
  await expect(library(page)).toBeVisible();
  await expect(mine.locator("img")).toHaveAttribute("src", /image=3&/);
  await library(page).getByRole("button", { name: "Synchronize all previews" }).click();
  await expect(library(page).getByRole("button", { name: "Synchronize all previews" })).toBeEnabled();
  await expect(mine.locator("img")).toHaveAttribute("src", /image=3&/);
  civitai.stop();
  await studio.stop();
  await studio.launch();
  await open(page);
  await expectLoaded(card(page, "harbor").locator("img"));
  await card(page, "harbor").getByRole("button", { name: "View gallery of harbor" }).click();
  await expectLoaded(gallery(page).locator("[data-stage] img"));
  expect(readdirSync(at("loras")).filter((name) => name !== "Previews").map((name) => createHash("sha256").update(readFileSync(at("loras", name))).digest("hex"))).toEqual(weights);
});

test("uses a LoRA, a prompt and a reference picture", async ({ page }) => {
  await open(page);
  await importAll(page);
  await card(page, "harbor").getByRole("slider", { name: "harbor strength" }).fill("0.65");
  await card(page, "harbor").getByRole("button", { name: "Use LoRA harbor" }).click();
  await expect(library(page)).toHaveCount(0);
  await expect(page.getByRole("slider", { name: "Strength of harbor" })).toHaveValue("0.65");
  const look = async () => {
    await open(page);
    await card(page, "harbor").getByRole("button", { name: "View gallery of harbor" }).click();
  };
  // With another kind of checkpoint, it chooses one that fits, and says so before.
  await page.getByRole("button", { name: "Manage LoRAs…" }).click();
  await library(page).getByRole("tab", { name: "Installed" }).click();
  await library(page).getByRole("button", { name: "Add and use old one" }).click();
  await expect(page.getByLabel("Model", { exact: true }).locator("option:checked")).toHaveText("old one");
  await page.getByRole("button", { name: "Manage LoRAs…" }).click();
  await library(page).getByRole("tab", { name: "Local LoRAs" }).click();
  await expect(card(page, "harbor")).toContainText("It doesn’t work with old one.");
  await expect(card(page, "harbor")).toContainText("“Use LoRA” chooses base xl.");
  await card(page, "harbor").getByRole("button", { name: "Use LoRA harbor" }).click();
  await expect(page.getByLabel("Model", { exact: true }).locator("option:checked")).toHaveText("base xl");
  await expect(page.getByRole("slider", { name: "Strength of harbor" })).toBeVisible();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await look();
  await gallery(page).getByRole("button", { name: "Copy prompt" }).click();
  await expect(gallery(page).getByText("Prompt copied.")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("a harbor at dawn");
  await gallery(page).getByRole("button", { name: "Use prompt" }).click();
  await expect(prompt(page)).toHaveValue("a harbor at dawn");
  await look();
  await gallery(page).getByRole("button", { name: "Use as reference image" }).click();
  await expect(page).toHaveURL(/#\/editing$/);
  await expect(library(page)).toHaveCount(0);
  await expect(page.getByRole("img", { name: "Picture to change" })).toBeVisible();
});

test("says which picture failed, repairs it, and makes a dataset only with permission", async ({ page }) => {
  await open(page);
  await importAll(page);
  const folder = at("loras/Previews/blue-harbor");
  const lost = path.join(folder, readdirSync(folder).find((name) => name.startsWith("preview-02"))!);
  rmSync(lost);
  await library(page).getByRole("button", { name: /^Download missing previews/ }).click();
  await expect.poll(() => existsSync(lost) && statSync(lost).size > 0).toBe(true);
  await expect(library(page).getByRole("button", { name: /^Download missing previews/ })).toBeEnabled();

  // A new picture whose file isn't there.
  const { images } = civitai.models[0].versions[0];
  images!.push({ id: 9, bytes: Buffer.from("not a picture") });
  await library(page).getByRole("button", { name: "Refresh previews" }).click();
  await expect(library(page).getByRole("alert")).toContainText("Blue Harbor");
  await expect(library(page).getByText(/4 of 5 pictures here/)).toBeVisible();
  await card(page, "harbor").getByRole("button", { name: "View gallery of harbor" }).click();
  await gallery(page).getByRole("button", { name: "Show picture 4" }).click();
  await expect(gallery(page).getByText(/This picture isn’t here:/)).toBeVisible();

  await gallery(page).getByRole("button", { name: "Create training dataset" }).click();
  await gallery(page).getByRole("checkbox", { name: "Use picture 2 for training" }).uncheck();
  await expect(gallery(page).getByText(/2 of 3 chosen/)).toBeVisible();
  await gallery(page).getByLabel("Name").fill("Harbor two");
  await expect(gallery(page).getByRole("button", { name: "Create dataset" })).toBeDisabled();
  await gallery(page).getByRole("checkbox", { name: /I made these pictures/ }).check();
  await shot(page, "previews-dataset");
  await gallery(page).getByRole("button", { name: "Create dataset" }).click();
  await expect(page.getByRole("heading", { name: /harbor-two/ })).toBeVisible();
  await expect(page.getByText("2 of 2 pictures are used.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Withdraw approval" })).toHaveCount(0);
  await expect(page.getByLabel("Caption of 001.png").or(page.getByLabel(/^Caption of 001/))).not.toHaveValue("");
});

const picker = (page: Page) => page.getByRole("dialog", { name: "Choose LoRAs" });
const pick = (page: Page, name: string) => picker(page).getByRole("list", { name: "LoRAs", exact: true }).getByRole("listitem", { name, exact: true });

test("chooses LoRAs by their pictures, with a strength for each", async ({ page }) => {
  fakeLora(at("loras", "second.safetensors"), "second", LORA.sdxl);
  fakeLora(at("loras", "older.safetensors"), "older", LORA.sd1);
  await open(page);
  await importAll(page);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Add LoRAs…" }).click();
  await expect(picker(page).getByText("3 LoRAs. 1 more for other models is hidden")).toBeVisible();
  await expectLoaded(pick(page, "harbor").locator("img"));
  await expect(pick(page, "harbor")).toContainText("Version V1 · SDXL 1.0");
  await expect(pick(page, "private").locator("img")).toHaveCount(0); // never someone else's picture

  await pick(page, "harbor").getByRole("slider").fill("0.65");
  await pick(page, "harbor").getByRole("button", { name: "Select harbor by its picture" }).click();
  await expect(pick(page, "harbor").getByRole("button", { name: "Select harbor by its picture" })).toHaveAttribute("aria-pressed", "true");
  await pick(page, "private").getByRole("button", { name: "Select LoRA private" }).click();
  await pick(page, "private").getByRole("slider").fill("1.2");
  const chosen = picker(page).getByRole("complementary", { name: "Selected LoRAs" });
  await expect(chosen.getByRole("slider", { name: "Strength of harbor" })).toHaveValue("0.65");
  await expect(chosen.getByRole("slider", { name: "Strength of private" })).toHaveValue("1.2");
  await shot(page, "picker");

  // Finding them.
  await picker(page).getByRole("searchbox").fill("harborstyle");
  await expect(picker(page).getByRole("list", { name: "LoRAs", exact: true }).getByRole("listitem")).toHaveCount(1);
  await picker(page).getByRole("searchbox").fill("");
  await pick(page, "second").getByRole("button", { name: "Favorite second" }).click();
  await picker(page).getByRole("button", { name: "Favorites (1)" }).click();
  await expect(picker(page).getByRole("list", { name: "LoRAs", exact: true }).getByRole("listitem")).toHaveCount(1);
  await picker(page).getByRole("button", { name: /^All LoRAs/ }).click();
  await picker(page).getByRole("button", { name: "Large" }).click();
  await expect(picker(page).getByRole("button", { name: "Large" })).toHaveAttribute("aria-pressed", "true");

  // The form shows them with their pictures. Nothing was started.
  await picker(page).getByRole("button", { name: "Done (2)" }).click();
  await expect(picker(page)).toHaveCount(0);
  await expect(page.getByRole("slider", { name: "Strength of private" })).toHaveValue("1.2");
  await expectLoaded(page.getByRole("form").getByRole("listitem", { name: "harbor" }).locator("img"));
  expect(studio.stored().rows).toBe(0);
  await page.getByRole("button", { name: "Remove private" }).click();
  await prompt(page).fill("a boat");
  await page.getByRole("form").getByRole("button", { name: "Generate" }).click();
  await expect.poll(() => studio.stored().rows).toBe(1);

  // After a reload, what was used, and one that needs another checkpoint.
  await page.reload();
  await page.getByRole("button", { name: "Add LoRAs…" }).click();
  await expect(picker(page).getByRole("button", { name: "Large" })).toHaveAttribute("aria-pressed", "true");
  await picker(page).getByRole("button", { name: "Recently used (1)" }).click();
  await expect(pick(page, "harbor")).toBeVisible();
  await picker(page).getByRole("button", { name: /^All LoRAs/ }).click();
  await picker(page).getByLabel("Only compatible ones").uncheck();
  await expect(pick(page, "older").getByRole("button", { name: "Select LoRA older" })).toBeDisabled();
  await expect(pick(page, "older")).toContainText("checkpoint. Add one in the Model Library.");
  await pick(page, "harbor").getByRole("button", { name: "Select LoRA harbor" }).click();
  for (const width of [390, 768, 1100, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await picker(page).evaluate((dialog) => [...dialog.querySelectorAll("*")].filter((each) => each.getBoundingClientRect().right > (each.closest("ul[aria-label=LoRAs] > li") ?? dialog).getBoundingClientRect().right + 1 && !each.closest("svg, .sr-only")).length)).toBe(0);
  }
});

test("keeps my own covers, fills the screen, and works offline", async ({ page }) => {
  await open(page);
  await importAll(page);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Add LoRAs…" }).click();
  const own = { name: "mine.png", mimeType: "image/png", buffer: await sharp({ create: { width: 80, height: 110, channels: 3, background: "#207040" } }).png().toBuffer() };
  await pick(page, "private").getByLabel("Add cover image of private").setInputFiles({ ...own, buffer: Buffer.from("no picture") });
  await expect(picker(page).getByRole("alert")).toContainText("isn't a picture");
  await pick(page, "private").getByLabel("Add cover image of private").setInputFiles(own);
  await expectLoaded(pick(page, "private").locator("img"));

  await pick(page, "harbor").getByRole("button", { name: "Preview gallery of harbor" }).click();
  await gallery(page).getByRole("button", { name: "Full screen" }).click();
  await expect(gallery(page).getByRole("button", { name: "Exit full screen (1 of 3)" })).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await gallery(page).getByRole("button", { name: "Exit full screen (2 of 3)" }).click();
  await expect(gallery(page).getByRole("button", { name: /^Exit full screen/ })).toHaveCount(0);
  await gallery(page).getByRole("button", { name: "Set as cover" }).click();
  await expect(gallery(page).getByText("This is the cover now.")).toBeVisible();
  await gallery(page).getByLabel("Choose a cover from this computer").setInputFiles(own);
  await expect(gallery(page).getByText("Your picture is the cover now.")).toBeVisible();
  await gallery(page).getByRole("button", { name: "Use this LoRA" }).click();
  await expect(gallery(page)).toHaveCount(0);
  await expect(pick(page, "harbor").getByRole("button", { name: "Remove LoRA harbor" })).toBeVisible();
  await expect(pick(page, "harbor").locator("img")).toHaveAttribute("src", /lora=/);

  // Both survive a synchronization, a restart and having no internet.
  await picker(page).getByText("Update pictures from Civitai").click();
  const synced = async () => ((await (await page.request.get(`${studio.url}/api/previews`)).json()) as { syncedAt: number; task: object | null });
  const before = (await synced()).syncedAt;
  await picker(page).getByRole("button", { name: "Synchronize all previews" }).click();
  await expect.poll(async () => { const { syncedAt, task } = await synced(); return task === null && syncedAt > before; }).toBe(true);
  civitai.stop();
  await studio.stop();
  await studio.launch();
  await page.reload();
  await page.getByRole("button", { name: "Add LoRAs…" }).click();
  for (const name of ["harbor", "private"]) {
    await expect(pick(page, name).locator("img")).toHaveAttribute("src", /lora=/);
    await expectLoaded(pick(page, name).locator("img"));
  }
  for (const name of ["harbor", "private"]) await pick(page, name).getByRole("button", { name: `Restore original cover of ${name}` }).click();
  await expect(pick(page, "harbor").locator("img")).toHaveAttribute("src", /image=1&/);
  await expect(pick(page, "private").locator("img")).toHaveCount(0);

  // A reference picture fills the editor, and starts nothing.
  await pick(page, "harbor").getByRole("button", { name: "Preview gallery of harbor" }).click();
  await gallery(page).getByRole("button", { name: "Use as reference image" }).click();
  await expect(page).toHaveURL(/#\/editing$/);
  await expect(page.getByText("Choose another picture")).toBeVisible();
  expect(studio.stored().rows).toBe(0);

  // Dark, remembered from the first thing drawn.
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByText("Dark", { exact: true }).click();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)).toBe("rgb(18, 20, 28)");
});
