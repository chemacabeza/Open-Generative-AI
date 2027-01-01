import type { Page } from "@playwright/test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { JobList } from "../../src/lib/jobs";
import { encodePng } from "../../src/lib/server/png";
import type { WomenState } from "../../src/lib/women";
import { fakeCheckpoint, TENSORS } from "../support/fakeCheckpoint";
import { fakeEngine } from "../support/fakeEngine";
import { fakeLora } from "../support/fakeLora";
import { startFakeMuapi, TEST_KEY, type FakeMuapi } from "../support/fakeMuapi";
import { expect, expectLoaded, StudioServer, test } from "./studio";

// Regenerate Woman: from a photograph to another one of the same woman, side by side, and back.

let root: string;
let studio: StudioServer;
let muapi: FakeMuapi;
const at = (...parts: string[]) => path.join(root, ...parts);
const calls = () => { try { return readFileSync(at("engine/calls"), "utf8").trim().split("\n"); } catch { return []; } };
const post = (url: string, body: object, method = "POST") => fetch(`${studio.url}${url}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((response) => response.json());
const women = async () => (await (await fetch(`${studio.url}/api/women`)).json()) as WomenState;
const history = async () => ((await (await fetch(`${studio.url}/api/jobs?limit=100`)).json()) as JobList).jobs;

test.setTimeout(45_000);
test.use({ actionTimeout: 6000 });
test.beforeEach(async () => {
  root = mkdtempSync(path.join(tmpdir(), "azulejo regenerate "));
  for (const folder of ["loras", "training"]) mkdirSync(at(folder));
  fakeCheckpoint(at("models/RealVisXL_V5.0_fp16.safetensors"), TENSORS.sdxl);
  fakeLora(at("loras/vera_lora.safetensors"), "vera");
  muapi = await startFakeMuapi();
  studio = await StudioServer.start({ HOME: root, AZULEJO_ENGINE_DIR: fakeEngine(at("engine")), AZULEJO_LORA_FOLDER: at("loras"), AZULEJO_MODEL_FOLDER: at("models"), AZULEJO_TRAINING_FOLDER: at("training"), CIVITAI_API_KEY: "", HF_TOKEN: "", MUAPI_API_KEY: TEST_KEY, MUAPI_BASE_URL: muapi.url });
  await post("/api/local/scan", {});
  await expect.poll(async () => ((await (await fetch(`${studio.url}/api/local`)).json()) as { loras: unknown[] }).loras.length).toBe(1);
  const { found } = (await (await fetch(`${studio.url}/api/local`)).json()) as { found: { id: number }[] };
  await post("/api/local/scan", { id: found[0].id }, "PUT");
  await expect.poll(async () => (await women()).candidates.length).toBe(1);
  await post("/api/women", { action: "add", sha256: (await women()).candidates[0].sha256, name: "Vera", words: "veraword", confirmed: true });
});
test.afterEach(async () => {
  await studio.dispose();
  await muapi.close();
  rmSync(root, { recursive: true, force: true });
});

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).filter({ visible: true });
const dialog = (page: Page) => page.locator("dialog[open]").filter({ has: page.locator("[data-carried]") });
const confirm = (page: Page, name: string) => page.locator("dialog[open]").filter({ hasNot: page.locator("[data-carried]") }).getByRole("button", { name, exact: true }).click();
const pictures = (page: Page, name: string) => page.getByRole("list", { name: `Photographs of ${name}` }).getByRole("listitem");
const regenerated = (page: Page, name: string) => page.getByRole("img", { name: `Regenerated photograph of ${name}` });
const shot = async (page: Page, name: string) => void (process.env.AZULEJO_SHOTS && (await page.screenshot({ path: path.join(process.env.AZULEJO_SHOTS, `${name}.png`) })));
const start = async (page: Page) => {
  await page.goto(`${studio.url}/women-studio`);
  await page.getByRole("button", { name: "Select Vera" }).click();
  await expect(button(page, "Regenerate Woman")).toBeDisabled(); // there is nothing to begin with
  await button(page, "Generate Image").click();
  await expect(pictures(page, "Vera")).toHaveCount(1);
  await expect(button(page, "Regenerate Woman")).toBeEnabled();
};

test("regenerates a woman, compares both, replaces her profile picture and brings it back", async ({ page }) => {
  await start(page);
  // It is directly below Generate Another.
  const [another, again] = [await button(page, "Generate Another").boundingBox(), await button(page, "Regenerate Woman").boundingBox()];
  expect(again!.y - another!.y - another!.height).toBeLessThan(20);
  await button(page, "Regenerate Woman").click();
  await expectLoaded(dialog(page).getByRole("img", { name: "The photograph of Vera to regenerate" }));
  for (const mode of ["Improve Quality", "New Portrait", "Full Body", "New Pose", "New Hairstyle", "New Outfit", "New Environment", "Custom Prompt"]) await expect(dialog(page).getByRole("radio", { name: mode })).toBeAttached();
  await expect(dialog(page).getByLabel("Positive prompt")).toHaveValue(/^Professional photorealistic photograph of the selected adult woman/);
  await expect(dialog(page).getByLabel("Negative prompt")).toHaveValue(/^Different identity, distorted face/);
  await dialog(page).getByText("New Outfit", { exact: true }).click();
  await dialog(page).getByRole("combobox", { name: "Outfit" }).selectOption("Business suit");
  await dialog(page).getByText("Advanced Settings").click();
  await dialog(page).getByLabel("Denoising strength").fill("0.6");
  await dialog(page).getByLabel("LoRA strength").fill("0.9");
  await dialog(page).getByLabel("Random seed").uncheck();
  await dialog(page).getByLabel("Seed", { exact: true }).fill("77");
  await shot(page, "regenerate-form");
  await dialog(page).getByRole("button", { name: "Regenerate", exact: true }).click();

  await expectLoaded(regenerated(page, "Vera"));
  await expectLoaded(page.getByRole("img", { name: "Original of Vera" }));
  const call = calls().at(-1)!;
  for (const each of ["|-p|veraword, Professional photorealistic (half-body photograph, head to hips:1.25) of an adult woman", "(tailored business suit:1.35)", ":0.9>|", "|-i|", "|--strength|0.6|", "|--seed|77|", "|-n|Different identity,", "|-W|832|-H|1216|"]) expect(call).toContain(each);
  await shot(page, "regenerate-compare");
  const [now, first] = await history();
  expect(now).toMatchObject({ woman: { look: { clothing: "suit" }, regenerated: { mode: "outfit", job: first.id } }, settings: { seed: 77, edit: { strength: 0.6 } } });
  expect((await women()).women[0].cover).toBeNull(); // nothing is replaced by itself

  // Never without a question.
  await dialog(page).getByRole("button", { name: "Replace Profile Image" }).click();
  await confirm(page, "Cancel");
  expect((await women()).women[0].cover).toBeNull();
  await dialog(page).getByRole("button", { name: "Replace Profile Image" }).click();
  await confirm(page, "Replace");
  await expect(dialog(page).getByRole("button", { name: "Is her profile picture" })).toBeDisabled();
  await expect(dialog(page).getByRole("button", { name: "Restore Previous Version" })).toBeDisabled(); // she had none before
  await dialog(page).getByRole("button", { name: "Save to Gallery" }).click();
  await expect(dialog(page).getByRole("button", { name: "♥ Saved to Gallery" })).toBeVisible();
  const download = page.waitForEvent("download");
  await dialog(page).getByRole("link", { name: "Download Image" }).click();
  expect((await download).suggestedFilename()).toContain(now.id);

  // Once more with the same choices, four at a time, and another picture on her card.
  writeFileSync(at("engine/blank-832.png"), encodePng(832, 1216, new Uint8Array(832 * 1216 * 3).fill(90)));
  await dialog(page).getByRole("button", { name: "Regenerate Again" }).click();
  await expect(dialog(page).getByRole("combobox", { name: "Outfit" })).toHaveValue("suit");
  await dialog(page).getByText("New Pose", { exact: true }).click();
  await dialog(page).getByLabel("Or in your own words").fill("leaning against a wall");
  await dialog(page).getByRole("button", { name: "4 variations" }).click();
  await dialog(page).getByRole("button", { name: "Regenerate", exact: true }).click();
  const variations = page.getByRole("list", { name: "Variations" }).getByRole("listitem");
  await expect(variations).toHaveCount(4);
  await expect(variations.locator("img")).toHaveCount(4);
  expect(calls().slice(-4).map((each) => /--seed\|(\d+)/.exec(each)![1])).toEqual(["77", "78", "79", "80"]);
  await variations.nth(2).getByRole("button").click();
  await dialog(page).getByRole("button", { name: "Replace Profile Image" }).click();
  await confirm(page, "Replace");
  await expect(dialog(page).getByRole("button", { name: "Is her profile picture" })).toBeVisible();

  // Everything is still there after a crash, and the first one can come back.
  await studio.stop();
  await studio.launch();
  await page.reload();
  await expect(pictures(page, "Vera")).toHaveCount(6);
  await page.getByRole("button", { name: /Her gallery · 1/ }).click();
  await expect(pictures(page, "Vera")).toHaveCount(1);
  await expectLoaded(page.getByRole("figure", { name: "Reference" }).getByRole("img"));
  await expect(page.getByRole("figure", { name: "Reference" })).toContainText("Original: before New Outfit");
  await button(page, "Compare with Original").click();
  await expectLoaded(regenerated(page, "Vera"));
  await dialog(page).getByRole("button", { name: "Restore Previous Version" }).click();
  await confirm(page, "Restore");
  await expect.poll(async () => { const [{ cover }] = (await women()).women; return Buffer.from(await (await fetch(studio.url + cover)).arrayBuffer()).length; }).toBeGreaterThan(100);
  expect((await women()).women[0].earlier).toHaveLength(1);
  await dialog(page).getByRole("button", { name: "Regenerate Again" }).click();
  await expect(dialog(page).getByRole("radio", { name: "New Outfit" })).toBeChecked();
  await expectLoaded(dialog(page).getByRole("img", { name: "The photograph of Vera to regenerate" }));
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  expect((await history()).every(({ status }) => status === "completed")).toBe(true);
});

test("a woman without a LoRA is regenerated too, and what can’t work is said", async ({ page }) => {
  const id = "created-44444444-4444-4444-8444-444444444444";
  await post("/api/women", { action: "save-profile", id, name: "Inés Vega", photo: null, prefs: { look: { clothing: "jeans" } }, profile: { nationalities: ["ES"], country: "ES", region: "", city: "Cádiz", age: 41, height: 168, occupation: "", personality: [], traits: { eyes: "green", hair: "black", length: "long", hairstyle: "wavy" }, accessories: [], context: true, roll: 3 } });
  await page.goto(`${studio.url}/women-studio`);
  await page.getByRole("button", { name: "Select Inés Vega" }).click();
  await expect(button(page, "Regenerate Woman")).toBeDisabled();
  await button(page, "Generate Image").click();
  await expect(button(page, "Regenerate Woman")).toBeEnabled();
  await button(page, "Regenerate Woman").click();
  await dialog(page).getByText("New Hairstyle", { exact: true }).click();
  await dialog(page).getByRole("combobox", { name: "Hairstyle" }).selectOption("Bob");
  await dialog(page).getByText("Advanced Settings").click();
  await expect(dialog(page).getByLabel("LoRA strength")).toHaveCount(0);
  await dialog(page).getByRole("button", { name: "Regenerate", exact: true }).click();
  await expectLoaded(regenerated(page, "Inés Vega"));
  expect(calls().at(-1)).toMatch(/41-year-old Spanish woman.*short chin-length bob-cut.*green eyes.*blue jeans/);
  await expect(dialog(page).getByRole("button", { name: "Open in LoRA Mixer" })).toHaveCount(0);
  await dialog(page).getByRole("button", { name: "Replace Profile Image" }).click();
  await confirm(page, "Replace");
  await dialog(page).getByRole("button", { name: "Restore Previous Version" }).click();
  await confirm(page, "Restore");
  await expect(dialog(page).getByRole("button", { name: "Replace Profile Image" })).toBeEnabled();
  expect((await women()).women.find((each) => each.id === id)!.portrait!.job).toBe((await history()).at(-1)!.id);

  await dialog(page).getByRole("button", { name: "Regenerate Again" }).click();
  await dialog(page).getByText("Custom Prompt", { exact: true }).click();
  await expect(dialog(page).getByText("Say what should change.")).toBeVisible();
  await expect(dialog(page).getByRole("button", { name: "Regenerate", exact: true })).toBeDisabled();
  // The photograph is deleted elsewhere while the window is open.
  await dialog(page).getByLabel("What should change").fill("laughing");
  const [{ id: newest }, { id: oldest }] = await history();
  await fetch(`${studio.url}/api/jobs/${oldest}`, { method: "DELETE" });
  await dialog(page).getByRole("button", { name: "Regenerate", exact: true }).click();
  await expect(dialog(page).getByRole("alert")).toContainText("deleted");
  expect((await history()).map((each) => each.id)).toEqual([newest]);
});

test("MuAPI is only used after a question, with one photograph and without her trigger word", async ({ page }) => {
  await start(page);
  await button(page, "Regenerate Woman").click();
  await dialog(page).getByText("New Environment", { exact: true }).click();
  await dialog(page).getByRole("combobox", { name: "Place" }).selectOption("Paris");
  await dialog(page).getByText("Advanced Settings").click();
  await dialog(page).getByLabel("Made with").selectOption("MuAPI Cloud (uses credits)");
  await expect(dialog(page).getByLabel("Generation model")).toHaveValue("edit/nano-banana-edit");
  for (const local of ["LoRA strength", "Denoising strength", "Sampling steps", "Guidance scale", "Random seed"]) await expect(dialog(page).getByLabel(local)).toHaveCount(0);
  await dialog(page).getByLabel(/aspect ratio/i).selectOption("3:4");
  await dialog(page).getByRole("button", { name: "Regenerate (uses credits)" }).click();
  await confirm(page, "Cancel");
  expect(muapi.seen.submissions).toHaveLength(0);
  await dialog(page).getByRole("button", { name: "Regenerate (uses credits)" }).click();
  await confirm(page, "Generate (uses credits)");
  await expectLoaded(regenerated(page, "Vera"));
  expect(muapi.seen.uploads).toHaveLength(1);
  expect(muapi.seen.submissions).toMatchObject([{ body: { aspect_ratio: "3:4", prompt: expect.stringMatching(/^Show the woman in this photograph in another place: on a Paris boulevard/) } }]);
  expect(JSON.stringify(muapi.seen.submissions[0].body)).not.toContain("veraword");
  expect(calls()).toHaveLength(1);
  await expect(pictures(page, "Vera")).toHaveCount(2);
  await dialog(page).getByRole("button", { name: "Keep Original" }).click();
  expect((await women()).women[0].cover).toBeNull();
});

for (const [name, width, height] of [["phone", 390, 844], ["small window", 1024, 640]] as const) test(`fits on a ${name}`, async ({ page }) => {
  await page.setViewportSize({ width, height });
  await start(page);
  await button(page, "Regenerate Woman").click();
  await dialog(page).getByText("Advanced Settings").click();
  const wide = () => dialog(page).evaluate((each) => each.scrollWidth - each.clientWidth);
  expect(await wide()).toBeLessThanOrEqual(0);
  await shot(page, `regenerate-form-${width}`);
  await dialog(page).getByRole("button", { name: "Regenerate", exact: true }).click();
  await expectLoaded(regenerated(page, "Vera"));
  expect(await wide()).toBeLessThanOrEqual(0);
  await shot(page, `regenerate-compare-${width}`);
});
