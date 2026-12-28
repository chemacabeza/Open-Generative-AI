import type { Page } from "@playwright/test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { crc32, deflateRawSync } from "node:zlib";
import sharp from "sharp";
import { fakeCheckpoint, TENSORS } from "../support/fakeCheckpoint";
import { fakeEngine } from "../support/fakeEngine";
import { FakeGoogle, zip } from "../support/fakeGoogle";
import { fakeLora, LORA } from "../support/fakeLora";
import { fakeTrainer } from "../support/fakeTrainer";
import { expect, StudioServer, test } from "./studio";

// The Google Photos library, with a stand-in for all of Google's servers.

let root: string;
let studio: StudioServer;
let google: FakeGoogle;
const at = (...parts: string[]) => path.join(root, ...parts);
const picture = (red: number, width = 600, height = 800) => sharp({ create: { width, height, channels: 3, background: { r: red, g: 90, b: 160 } } }).png().toBuffer();
const environment = () => ({ HOME: root, AZULEJO_ENGINE_DIR: fakeEngine(at("engine")), AZULEJO_LORA_FOLDER: at("loras"), AZULEJO_MODEL_FOLDER: at("models"), AZULEJO_TRAINING_FOLDER: at("training"), AZULEJO_GOOGLE_URL: google.url, CIVITAI_API_KEY: "", HF_TOKEN: "" });
let links: string[];

test.beforeEach(async () => {
  root = mkdtempSync(path.join(tmpdir(), "azulejo photos "));
  for (const folder of ["loras", "training"]) mkdirSync(at(folder));
  fakeCheckpoint(at("models/base xl.safetensors"), TENSORS.sdxl);
  fakeTrainer(at("training"), { stepMs: 50 });
  fakeLora(at("loras/lisboa_v1.safetensors"), "lisboa", LORA.sdxl);
  fakeLora(at("loras/other.safetensors"), "other", LORA.sdxl);
  google = await new FakeGoogle().start();
  links = [google.link("LisboaAlbum12345", { title: "Studio: Lisboa · Dec 1 – 5 📸", cover: await picture(20, 600, 315) }), google.link("PortoAlbum123456", { title: "Studio: Porto", cover: await picture(200, 600, 315) }), google.link("PrivateAlbum1234", { answer: "sign-in" })];
  writeFileSync(at("Lisboa.zip"), zip([{ name: "one.png", bytes: await picture(10) }, { name: "two.png", bytes: await picture(90), deflate: true }, { name: "three.png", bytes: await picture(170) }, { name: "again.png", bytes: await picture(10) }, { name: "clip.mp4", bytes: Buffer.from("x") }], crc32, deflateRawSync));
  studio = await StudioServer.start(environment());
});
test.afterEach(async () => {
  await studio.dispose();
  google.stop();
  rmSync(root, { recursive: true, force: true });
});

const shot = async (page: Page, name: string) => void (process.env.AZULEJO_SHOTS && (await page.screenshot({ path: path.join(process.env.AZULEJO_SHOTS, `${name}.png`) })));
const album = (page: Page, name: string) => page.getByRole("list", { name: "Albums" }).getByRole("listitem", { name });
const pictures = (page: Page) => page.getByRole("list", { name: "Imported pictures" }).getByRole("listitem");
async function addLinks(page: Page) {
  await page.goto(`${studio.url}/#/photos`);
  await page.getByRole("button", { name: "Import multiple links" }).click();
  await page.getByLabel("Links, in any kind of text").fill(`My albums:\n${links.join("\n")}\n${links[0]}`);
  await expect(page.getByText("3 links found, and 1 repeated.")).toBeVisible();
  await page.getByRole("button", { name: "Import links" }).click();
  await expect(album(page, "Studio: Lisboa")).toBeVisible();
  await expect(album(page, "Google Photos link").getByText("Asks for a Google sign-in")).toBeVisible();
}
async function importZip(page: Page) {
  await album(page, "Studio: Lisboa").getByRole("button", { name: "View Gallery of Studio: Lisboa", exact: true }).click();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Studio: Lisboa");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Import Photos" }).click();
  await (await chooser).setFiles(at("Lisboa.zip"));
  await expect(page.getByLabel("Last import")).toContainText("3 new pictures. 1 picture was here already and stored once. 1 left out.");
  await expect(pictures(page)).toHaveCount(3);
}

test("registers many links with their covers, tells them apart from imported pictures, and keeps everything", async ({ page }) => {
  await addLinks(page);
  const lisboa = album(page, "Studio: Lisboa");
  await expect(lisboa.getByText("No photographs imported yet")).toBeVisible();
  await expect(lisboa.getByText("Import required")).toBeVisible();
  const open = lisboa.getByRole("link", { name: "Open Album Studio: Lisboa in Google Photos" });
  await expect(open).toHaveAttribute("href", links[0]);
  await expect(open).toHaveAttribute("rel", "noreferrer");
  await expect.poll(() => lisboa.locator("img").evaluate((each: HTMLImageElement) => each.naturalWidth)).toBe(600);
  await importZip(page);
  // The browser made small pictures for all of them.
  await expect.poll(() => readdirSync(path.join(studio.dataDir, "photos/Thumbnails")).filter((name) => /^[0-9a-f]{64}\.webp$/.test(name)).length).toBe(3);

  // Without Google, and after a crash.
  google.stop();
  await studio.stop();
  await studio.launch();
  await page.goto(`${studio.url}/#/photos`);
  await expect(album(page, "Studio: Lisboa").getByText("3 photographs imported")).toBeVisible();
  await expect(page.getByText("3 links, 3 pictures on this computer")).toBeVisible();
  await page.getByRole("button", { name: "Imported images (3)" }).click();
  await expect(pictures(page)).toHaveCount(3);
  await expect.poll(() => pictures(page).first().locator("img").evaluate((each: HTMLImageElement) => each.naturalWidth)).toBe(384);
});

test("renames, favorites, filters and removes albums without losing pictures", async ({ page }) => {
  await addLinks(page);
  await importZip(page);
  await page.getByLabel("Name", { exact: true }).fill("Lisbon");
  await page.getByLabel("Description").fill("By the river");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("button", { name: "Back to all albums" }).click();
  await expect(album(page, "Lisbon").getByText("By the river")).toBeVisible();
  await album(page, "Lisbon").getByRole("button", { name: "Favorite Lisbon" }).click();
  await page.getByRole("button", { name: "Favorites (1)" }).click();
  await expect(page.getByRole("list", { name: "Albums" }).getByRole("listitem")).toHaveCount(1);
  await page.getByRole("button", { name: /^All albums/ }).click();
  await page.getByLabel("Search photos and albums").fill("porto");
  await expect(page.getByRole("list", { name: "Albums" }).getByRole("listitem")).toHaveCount(1);
  await page.getByLabel("Search photos and albums").fill("");
  await page.getByLabel("Show albums").selectOption({ label: "Links that ask for a sign-in" });
  await expect(page.getByRole("list", { name: "Albums" }).getByRole("listitem")).toHaveCount(1);
  await page.getByLabel("Show albums").selectOption({ label: "Everything" });
  await album(page, "Lisbon").getByRole("button", { name: "Remove Lisbon from library" }).click();
  await expect(page.getByText("The album in Google Photos isn’t changed or deleted.", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Remove from library", exact: true }).click();
  await expect(page.getByRole("list", { name: "Albums" }).getByRole("listitem")).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Imported images (3)" })).toBeVisible();
});

test("shows pictures in full size with zoom and keys, and sends one to image editing", async ({ page }) => {
  await addLinks(page);
  await importZip(page);
  await pictures(page).first().getByRole("button", { name: /^Open / }).click();
  const viewer = page.getByRole("dialog");
  await expect(viewer.getByText("Picture 1 of 3")).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(viewer.getByText("Picture 2 of 3")).toBeVisible();
  await viewer.getByRole("button", { name: "Previous picture" }).click();
  await viewer.getByRole("button", { name: "Previous picture" }).click();
  await expect(viewer.getByText("Picture 3 of 3")).toBeVisible();
  const width = () => viewer.locator("[data-stage] img").evaluate((each) => each.getBoundingClientRect().width);
  const before = await width();
  await viewer.getByRole("button", { name: "Zoom in" }).click();
  await expect.poll(async () => Math.round(((await width()) / before) * 10)).toBe(15);
  await viewer.getByRole("button", { name: "Change cover to this" }).click();
  await expect(viewer.getByRole("button", { name: "This is the cover" })).toBeVisible();
  await viewer.getByRole("button", { name: "Use as reference image" }).click();
  await expect(page).toHaveURL(/#\/edit/);
  expect(studio.stored().rows).toBe(0); // nothing was generated
  await page.goto(`${studio.url}/#/photos`);
  await expect(page.getByRole("button", { name: "Reference images (1)" })).toBeVisible();
});

test("links an album to a LoRA with its cover, and makes a dataset that waits for approval", async ({ page }) => {
  await page.goto(studio.url);
  await page.getByRole("form").getByText("Local AI", { exact: true }).click();
  await page.getByRole("button", { name: "Open Model Library" }).click();
  await page.getByRole("button", { name: "Add and use base xl" }).click();
  await addLinks(page);
  await importZip(page);
  await page.getByRole("button", { name: "Associate LoRA" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("list", { name: "LoRAs" }).getByRole("listitem").first()).toContainText("Similar name");
  await dialog.getByRole("list", { name: "LoRAs" }).getByRole("button").first().click();
  await dialog.getByLabel(/Also show this album’s cover/).check();
  await dialog.getByRole("button", { name: "Link to LoRA" }).click();
  await expect(page.getByRole("button", { name: "LoRA: lisboa_v1" })).toBeVisible();
  await expect.poll(() => existsSync(at("loras/Previews/_covers")) && readdirSync(at("loras/Previews/_covers")).length).toBe(1);

  await page.getByRole("button", { name: "Select all" }).click();
  await pictures(page).first().getByRole("checkbox").uncheck();
  await page.getByRole("button", { name: "Add to training dataset" }).click();
  await expect(page.getByText("2 pictures chosen.", { exact: false })).toBeVisible();
  const create = page.getByRole("button", { name: "Create dataset" });
  await expect(create).toBeDisabled();
  await page.getByRole("dialog").getByRole("checkbox").check();
  await create.click();
  await expect(page).toHaveURL(/#\/training/);
  await page.goto(`${studio.url}/#/photos`);
  await page.getByRole("button", { name: "LoRA datasets (1)" }).click();
  await expect(page.getByText("2 pictures, needs your review")).toBeVisible();
  const training = (await (await page.request.get(`${studio.url}/api/training`)).json()) as { jobs: unknown[] };
  expect(training.jobs).toEqual([]);

  // The album is a card inside "Choose LoRAs" too, and stands for its LoRA there.
  await page.goto(studio.url);
  await page.getByRole("button", { name: "Add LoRAs…" }).click();
  const picker = page.getByRole("dialog", { name: "Choose LoRAs" });
  await picker.getByRole("button", { name: "Google Photos", exact: true }).click();
  await expect(picker.getByRole("list", { name: "Albums without a LoRA" }).getByRole("listitem")).toHaveCount(2);
  const card = picker.getByRole("list", { name: "Ready to select" }).getByRole("listitem");
  await expect(card).toContainText("Ready to use");
  await shot(page, "album-shelf");
  await card.getByRole("button", { name: "Select Character Lisboa" }).click();
  const selected = picker.getByRole("complementary", { name: "Selected LoRAs" }).getByRole("listitem", { name: "Lisboa", exact: true });
  await expect(selected).toHaveCount(1); // by the album's name, and this very file
  await expect(selected.getByRole("slider", { name: "Strength of lisboa_v1" })).toBeVisible();

  // Among the characters, the LoRA has the album's name and photographs, once.
  await picker.getByRole("button", { name: /^All Characters/ }).click();
  const her = picker.getByRole("list", { name: "Characters", exact: true }).getByRole("listitem").filter({ hasText: "Google Photos" });
  await expect(her).toHaveCount(1);
  await expect(her.getByText("Lisboa", { exact: true })).toBeVisible();
  await expect(her).toContainText("3 photos");
  await shot(page, "album-character");
  await her.getByRole("button", { name: /^Preview Gallery of/ }).click();
  const viewer = page.getByRole("dialog").filter({ hasText: "Picture 1 of 3" });
  await viewer.getByRole("button", { name: "Next picture" }).click();
  await expect(page.getByText("Picture 2 of 3")).toBeVisible();
  const covers = () => readdirSync(at("loras/Previews/_covers")).join();
  const before = covers();
  await page.getByRole("button", { name: "Set as character cover" }).click();
  await expect.poll(covers).not.toBe(before);
  await page.getByRole("dialog").filter({ hasText: "Picture 2 of 3" }).getByRole("button", { name: "Close", exact: true }).click();
  await expect(picker).toBeVisible();

  // Only the user can say that she may be photographed. Women Studio asks once, with everything filled in.
  await picker.getByRole("button", { name: "Add Lisboa to Women Studio" }).click();
  const review = page.getByRole("dialog", { name: "Check and save" });
  await expect(review.getByLabel("Name", { exact: true })).toHaveValue("Lisboa");
  await expect(review.getByRole("checkbox")).not.toBeChecked();
  await review.getByRole("checkbox").check();
  await shot(page, "album-woman");
  await review.locator("button.btn-main").click();
  await expect(review).toHaveCount(0);
  await page.getByRole("button", { name: "View gallery: Lisboa" }).click();
  await expect(page.getByText("Picture 1 of 3")).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("tab", { name: "Prompt Gallery" }).click();
  await expect(page.getByRole("button", { name: "Full screen: Lisboa" })).toHaveCount(3);
});

test("has an address of its own, and remembers names, covers and the order of albums", async ({ page }) => {
  await addLinks(page);
  await page.goto(`${studio.url}/google-photos`);
  const names = () => page.getByRole("list", { name: "Albums" }).getByRole("listitem").evaluateAll((all) => all.map((each) => each.getAttribute("aria-label")));
  await expect.poll(names).toEqual(["Google Photos link", "Studio: Lisboa · Dec 1 – 5 📸", "Studio: Porto"].map((name) => expect.stringContaining(name.split(" ·")[0])));
  await album(page, "Studio: Porto").getByRole("button", { name: "Rename Album" }).click();
  await page.getByLabel("Name of the character or album").fill("Ana");
  await page.getByRole("button", { name: "Rename", exact: true }).click();
  await expect.poll(async () => (await names())[0]).toBe("Ana");
  await page.getByLabel("Sort by").selectOption("date");
  await expect.poll(async () => (await names())[0]).toContain("Lisboa");
  await page.getByRole("button", { name: "List", exact: true }).click();
  await importZip(page);
  await page.getByRole("button", { name: "Back to all albums" }).click();
  await expect(page).toHaveURL(`${studio.url}/google-photos`);
  await album(page, "Studio: Lisboa").getByRole("button", { name: "Change Cover" }).click();
  await page.getByRole("button", { name: "Use two.png as the cover" }).click();
  const cover = album(page, "Studio: Lisboa").locator("img");
  await expect(cover).toHaveAttribute("src", /image=/);
  const chosen = await cover.getAttribute("src");
  await studio.stop();
  await studio.launch();
  await page.reload();
  await expect(album(page, "Studio: Lisboa").locator("img")).toHaveAttribute("src", new RegExp(/image=(\w{20})/.exec(chosen!)![1]));
  await expect(page.getByRole("button", { name: "List", exact: true })).toHaveAttribute("aria-pressed", "true");
  for (const width of [1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await page.getByRole("button", { name: "Grid", exact: true }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  }
});

test("connects to Google, imports what was picked, and disconnects", async ({ page, context, problems }) => {
  await page.goto(`${studio.url}/#/photos`);
  await page.getByRole("button", { name: "Connect Google Photos" }).click();
  await expect(page.getByText(`${studio.url}/api/photos/google/callback`)).toBeVisible();
  await page.getByLabel("Client ID").fill("123-abc.apps.googleusercontent.com");
  await page.getByLabel("Client secret").fill("GOCSPX-notarealsecret");
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByRole("link", { name: "Sign in with Google" }).click();
  await expect(page.getByText("Google Photos is connected.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Select photos" })).toBeVisible();
  google.picked = [{ name: "beach.png", bytes: await picture(33) }, { name: "clip.mp4", type: "VIDEO", bytes: Buffer.from("x") }];
  await context.route("https://photos.google.com/**", (route) => route.fulfill({ body: "Google’s page" }));
  const opened = context.waitForEvent("page");
  await page.getByRole("button", { name: "Select photos" }).click();
  await (await opened).waitForURL("https://photos.google.com/picker/session-1/autoclose");
  await expect(page.getByText("Waiting for your selection.", { exact: false })).toBeVisible();
  await shot(page, "select-photos");
  google.done = true;
  await expect(page.getByLabel("Last import")).toContainText("1 new picture.", { timeout: 15_000 });
  await page.getByRole("button", { name: "Imported images (1)" }).click();
  await page.getByLabel("Select beach.png").check();
  await page.getByRole("button", { name: "Add to training dataset" }).click();
  await page.getByLabel(/I won’t publish it/).waitFor();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Disconnect Google Photos" }).click();
  await expect(page.getByRole("link", { name: "Sign in with Google" })).toBeVisible();
  expect(problems.splice(0)).toEqual(["outside request: https://photos.google.com/picker/session-1/autoclose"]); // only the page that the user opened
  expect(studio.output).not.toMatch(/GOCSPX|refresh-1|access-1|code-1/);
});

test("works on a phone, and takes dropped files", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await addLinks(page);
  const bytes = (await picture(50)).toString("base64");
  const data = await page.evaluateHandle((text) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([Uint8Array.from(atob(text), (each) => each.charCodeAt(0))], "dropped.png", { type: "image/png" }));
    return transfer;
  }, bytes);
  await page.getByRole("heading", { name: "Google Photos", exact: true }).dispatchEvent("drop", { dataTransfer: data });
  await expect(page.getByRole("button", { name: "Imported images (1)" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});
