import type { Page } from "@playwright/test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { fakeCheckpoint, TENSORS } from "../support/fakeCheckpoint";
import { fakeEngine } from "../support/fakeEngine";
import { fakeTrainer } from "../support/fakeTrainer";
import { expect, expectLoaded, StudioServer, test } from "./studio";

// The interface against the real server, with stand-ins for the trainer, the engine and the graphics card.

let root: string;
let studio: StudioServer;
let trainer: ReturnType<typeof fakeTrainer>;
const at = (...parts: string[]) => path.join(root, ...parts);

test.beforeEach(async () => {
  root = mkdtempSync(path.join(tmpdir(), "azulejo train "));
  for (const folder of ["bin", "loras", "training"]) mkdirSync(at(folder));
  writeFileSync(at("bin/nvidia-smi"), `#!/bin/sh\necho 'NVIDIA Test Card, 12, 500, 16376, 41'\n`, { mode: 0o755 });
  fakeCheckpoint(at("models/sd_xl_base_1.0.safetensors"), TENSORS.sdxl);
  trainer = fakeTrainer(at("training"), { stepMs: 400 });
  studio = await StudioServer.start({ HOME: root, PATH: `${at("bin")}:${process.env.PATH}`, AZULEJO_ENGINE_DIR: fakeEngine(at("engine")), AZULEJO_LORA_FOLDER: at("loras"), AZULEJO_MODEL_FOLDER: at("models"), AZULEJO_TRAINING_FOLDER: at("training"), CIVITAI_API_KEY: "", HF_TOKEN: "" });
});
test.afterEach(async () => {
  await studio.dispose();
  rmSync(root, { recursive: true, force: true });
});

const tab = (page: Page, name: string) => page.getByRole("tab", { name: new RegExp(`^${name}`) });
const shot = async (page: Page, name: string) => void (process.env.AZULEJO_SHOTS && (await page.screenshot({ path: path.join(process.env.AZULEJO_SHOTS, `${name}.png`), fullPage: true })));
const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name });

test("from my own pictures to a tested LoRA that I can use", async ({ page }) => {
  await page.goto(`${studio.url}/#/training`);
  await expect(page.getByText("NVIDIA Test Card found.")).toBeVisible();
  await tab(page, "Local Images").click();
  await page.getByLabel("Name").fill("Blue Harbor");
  await page.getByLabel("What it shows, in one word").fill("harbor");
  const files = await Promise.all([1, 2, 3].map(async (shade) => ({ name: `my ${shade}.png`, mimeType: "image/png", buffer: await sharp({ create: { width: 80, height: 80, channels: 3, background: { r: shade * 40, g: 90, b: 160 } } }).png().toBuffer() })));
  await page.locator("input[type=file]").setInputFiles(files);
  await expect(button(page, "Import local images")).toBeDisabled(); // not without the user's word
  await page.getByRole("checkbox", { name: /I made these pictures/ }).check();
  await button(page, "Import local images").click();

  // The dataset opens by itself.
  await expect(page.getByRole("heading", { name: "blue-harbor" })).toBeVisible();
  await expect(page.getByText("3 of 3 pictures are used.")).toBeVisible();
  await expect(page.getByRole("list", { name: "Pictures" }).getByRole("listitem")).toHaveCount(3);
  await expectLoaded(page.getByRole("list", { name: "Pictures" }).getByRole("img").first());
  await expect(button(page, "Approve for training")).toBeDisabled();
  await button(page, "Generate captions").click();
  await expect(page.getByLabel("Caption of 001.png")).toHaveValue("blueharborazl harbor, smiling");
  await page.getByLabel("Caption of 001.png").fill("blueharborazl harbor at dawn");
  await page.getByLabel("Caption of 001.png").blur();
  await page.getByRole("checkbox", { name: "Use this picture" }).nth(2).uncheck();
  await expect(page.getByText("2 of 3 pictures are used.")).toBeVisible();
  await shot(page, "training-dataset");
  await button(page, "Approve for training").click();
  await expect(button(page, "Withdraw approval")).toBeVisible();

  await tab(page, "Training Configuration").click();
  await page.getByLabel("Network rank").fill("8");
  await button(page, "Save settings").click();
  await tab(page, "Training Datasets").click();
  await button(page, "Back to all datasets").click();
  await expect(page.getByText("Needs your review")).toBeVisible(); // other settings need another approval
  await page.getByLabel("Select blue-harbor").check();
  await button(page, "Approve selected").click();
  await shot(page, "training-review");
  await button(page, /^Train all approved LoRAs/).dblclick();

  await expect(page.getByRole("heading", { name: "blue_harbor_sdxl_v1: Training" })).toBeVisible();
  await button(page, "Pause training").click();
  await expect(page.getByText("The graphics memory is free for images.")).toBeVisible();
  await button(page, "Resume training").click();
  await expect(page.getByRole("heading", { name: "Validation pictures" })).toBeVisible();
  await expectLoaded(page.getByRole("tabpanel").getByRole("img").first());
  await shot(page, "training-progress");
  await expect(page.getByRole("heading", { name: "blue_harbor_sdxl_v1: Finished" })).toBeVisible({ timeout: 25_000 });
  await button(page, "Show the log").click();
  await expect(page.locator("pre")).toContainText("steps: started");

  await tab(page, "Compare Results").click();
  await expect(page.getByText(/Likeness of the face: 0.10 without it, 0.70 at strength 1/)).toBeVisible();
  await expect(page.getByRole("tabpanel").getByRole("img")).toHaveCount(12);
  await expect(page.getByText("Strength 0.7").first()).toBeVisible();
  await shot(page, "training-compare");
  const calls = readFileSync(at("engine/calls"), "utf8").trim().split("\n");
  expect(calls).toHaveLength(12);
  expect(calls.filter((call) => call.includes("<lora:a01:0.4>"))).toHaveLength(3);
  expect(calls.filter((call) => !call.includes("<lora:"))).toHaveLength(3);
  expect(calls.every((call) => call.includes("|--seed|42|"))).toBe(true);
  expect(readdirSync(at("loras"))).toEqual(["blue_harbor_sdxl_v1.safetensors"]);
  expect(readFileSync(at("training/.engine/calls"), "utf8").match(/run\.py/g)).toHaveLength(1); // the double click trained once
  expect(readFileSync(path.join(at("training/blue-harbor/output"), readdirSync(at("training/blue-harbor/output"))[0], "train/001.txt"), "utf8")).toBe("blueharborazl harbor at dawn\n");

  await tab(page, "Generated LoRAs").click();
  await button(page, "Use LoRA").click();
  await expect(page.getByRole("heading", { name: "Image Generation" })).toBeVisible();
  await expect(page.getByRole("group", { name: "LoRAs" }).getByText("blue_harbor_sdxl_v1")).toBeVisible();
});

test("a failure is explained, keeps its log and can go on; a crash of the app too", async ({ page }) => {
  trainer.set({ stepMs: 100, crashAt: 400 });
  const post = (body: object) => fetch(`${studio.url}/api/training`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((response) => response.json());
  await post({ action: "create", name: "ana", subject: "tile", rights: true });
  const file = await sharp({ create: { width: 80, height: 80, channels: 3, background: "#1f3f9e" } }).png().toBuffer();
  expect((await fetch(`${studio.url}/api/training/images?dataset=ana`, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: new Uint8Array(file) })).status).toBe(200);
  await post({ action: "prepare", datasets: ["ana"] });
  await post({ action: "describe", datasets: ["ana"] });
  await expect.poll(async () => (await post({ action: "approve", datasets: ["ana"], approved: true })).datasets?.[0]?.approved).toBe(true);
  await post({ action: "train", datasets: ["ana"] });
  await page.goto(`${studio.url}/#/training`);
  await tab(page, "Training Queue").click();
  await expect(page.getByText(/ran out of memory/)).toBeVisible({ timeout: 20_000 });

  trainer.set({ stepMs: 600 });
  await button(page, "Resume training").click();
  await expect(page.locator("[data-status=training]")).toBeVisible({ timeout: 20_000 });
  await studio.stop();
  await studio.launch();
  await page.reload();
  await tab(page, "Training Queue").click();
  await expect(page.getByText("The app closed while this was running.")).toBeVisible({ timeout: 30_000 });
  await expect(button(page, "Resume training")).toBeVisible();
});

test("fits a phone, and refuses what it doesn't know", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${studio.url}/#/training`);
  await expect(button(page, "Find my LoRAs")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  const send = (body: string, type = "application/json") => fetch(`${studio.url}/api/training`, { method: "POST", headers: { "Content-Type": type }, body }).then(({ status }) => status);
  expect(await send(`{"action":"constructor"}`)).toBe(400);
  expect(await send(`{"action":"prepare","datasets":["../.."]}`)).toBe(404);
  expect((await fetch(`${studio.url}/api/training/file?dataset=x&name=../../etc/passwd`)).status).toBe(404);
});
