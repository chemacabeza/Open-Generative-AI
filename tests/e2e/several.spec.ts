import type { Page } from "@playwright/test";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { JobList, JobView } from "../../src/lib/jobs";
import type { LocalState } from "../../src/lib/models";
import { fakeCheckpoint, TENSORS } from "../support/fakeCheckpoint";
import { fakeEngine } from "../support/fakeEngine";
import { fakeLora } from "../support/fakeLora";
import { fakeTrainer } from "../support/fakeTrainer";
import { expect, expectLoaded, StudioServer, test } from "./studio";

// Several people in one picture, and the model that is chosen for the next one, with stand-ins for the engine and the face finder.

let root: string;
let studio: StudioServer;
let trainer: ReturnType<typeof fakeTrainer>;
let state: LocalState;
const at = (...parts: string[]) => path.join(root, ...parts);
const calls = () => readFileSync(at("engine/calls"), "utf8").trim().split("\n");
const ask = async <T>(url: string, body?: object, method = body ? "POST" : "GET") => (await fetch(`${studio.url}${url}`, { method, headers: { "Content-Type": "application/json" }, ...(body && { body: JSON.stringify(body) }) })).json() as Promise<T>;
const jobs = async () => (await ask<JobList>("/api/jobs")).jobs;
const idOf = (name: string) => state.models.find((model) => model.name === name)!.id;

/** What the LoRA Mixer sends for three women. */
async function three(settings: object = {}): Promise<JobView> {
  const requestId = crypto.randomUUID();
  const loras = state.loras.map(({ sha256, name }) => ({ sha256, name, strength: 0.7, modelId: null, versionId: null, versionName: null }));
  const people = loras.map(({ sha256, name }) => ({ lora: sha256, name, prompt: `${name} whole`, face: `${name} close`, extras: [] }));
  await ask("/api/jobs", { requestId, mode: "local", model: idOf("RealVisXL"), prompt: "three women on a street", aspectRatio: "16:9", settings: { negativePrompt: "blur", steps: 30, guidance: 6, seed: 2223152487, sampler: "euler_a", loras, people, ...settings } });
  await expect.poll(async () => (await ask<JobView>(`/api/jobs/${requestId}`)).status, { timeout: 15_000 }).toMatch(/completed|failed/);
  return ask<JobView>(`/api/jobs/${requestId}`);
}

test.setTimeout(60_000);
test.beforeEach(async () => {
  root = mkdtempSync(path.join(tmpdir(), "azulejo several "));
  for (const folder of ["loras", "training"]) mkdirSync(at(folder));
  fakeCheckpoint(at("models/RealVisXL.safetensors"), TENSORS.sdxl);
  fakeCheckpoint(at("models/ArtDiffusion.safetensors"), { ...TENSORS.sdxl, extra: [1] }); // another file, not a copy
  for (const name of ["alina", "aaju", "allison"]) fakeLora(at("loras", `${name}.safetensors`), name);
  trainer = fakeTrainer(at("training"), { faces: 4 });
  studio = await StudioServer.start({ HOME: root, AZULEJO_ENGINE_DIR: fakeEngine(at("engine")), AZULEJO_LORA_FOLDER: at("loras"), AZULEJO_MODEL_FOLDER: at("models"), AZULEJO_TRAINING_FOLDER: at("training") });
  state = await ask<LocalState>("/api/local/scan", {});
  await expect.poll(async () => (state = await ask<LocalState>("/api/local")).loras.length).toBe(3);
  for (const { id } of state.found!) await ask("/api/local/scan", { id }, "PUT");
  state = await ask<LocalState>("/api/local");
  expect(state.models).toHaveLength(2);
  await ask("/api/local/selected", { model: idOf("ArtDiffusion") }, "PUT");
});
test.afterEach(async () => {
  await studio.dispose();
  rmSync(root, { recursive: true, force: true });
});

const preview = (page: Page) => page.getByRole("region", { name: "Preview" });
const check = (page: Page) => page.getByRole("group", { name: "Check this image" });

test("a picture with four women instead of three is shown, and can be kept", async ({ page }) => {
  const job = await three();
  expect(job.outcome).toEqual({ faces: { wanted: 3, found: 4, missing: [], accepted: false } });
  const scenes = calls().slice(0, 3);
  expect(new Set(scenes.map((call) => /--seed\|(\d+)/.exec(call)![1])).size).toBe(3);
  expect(scenes.map((call) => call.includes("layout.png"))).toEqual([false, true, true]);

  await page.goto(`${studio.url}/#/image`);
  await expectLoaded(preview(page).getByRole("img"));
  await expect(check(page)).toContainText("This picture shows 4 faces instead of 3.");
  await expect(page.getByText("Needs a look")).toBeVisible();
  await page.reload(); // nothing is lost
  await check(page).getByRole("button", { name: "Keep this image" }).click();
  await expect(check(page)).toHaveCount(0);
  await expect(preview(page)).toContainText("This picture shows 4 faces instead of 3.");
  await studio.stop();
  await studio.launch();
  await page.reload();
  await expectLoaded(preview(page).getByRole("img"));
  await expect(check(page)).toHaveCount(0);
  await expect(page.getByText("Needs a look")).toHaveCount(0);
});

test("Generate again never repeats the seed that didn't work", async ({ page }) => {
  await three();
  trainer.set({ faces: 3 });
  await page.goto(`${studio.url}/#/image`);
  await check(page).getByRole("button", { name: "Generate again" }).click();
  await expect.poll(async () => (await jobs()).map(({ status }) => status), { timeout: 15_000 }).toEqual(["completed", "completed"]);
  const [again, first] = await jobs();
  expect(again.settings!.seed).not.toBe(first.settings!.seed);
  expect(again).toMatchObject({ modelName: "RealVisXL", outcome: null, settings: { steps: 30, people: [{}, {}, {}] } });
  await expect(check(page)).toHaveCount(0);
});

test("the form's model and the model of an older image are told apart, and the chosen one is really used", async ({ page }) => {
  writeFileSync(at("engine/fail"), "[E] ggml_vulkan: Device memory allocation failed: ErrorOutOfDeviceMemory\n");
  const job = await three();
  expect(job).toMatchObject({ status: "failed", outcome: { problem: "memory" } });
  rmSync(at("engine/fail"));
  const before = calls().length;
  trainer.set({ faces: 3 });

  await page.goto(`${studio.url}/#/image`);
  await expect(page.getByLabel("Model", { exact: true })).toHaveValue(idOf("ArtDiffusion"));
  await expect(preview(page).getByRole("heading", { name: "There wasn’t enough memory" })).toBeVisible();
  await expect(preview(page)).toContainText("Model: RealVisXL");
  await expect(preview(page)).toContainText("The form is set to ArtDiffusion, which the next one will use.");
  await expect(preview(page).getByRole("button", { name: "Generate again with RealVisXL" })).toBeVisible();
  await preview(page).getByRole("button", { name: "Generate with ArtDiffusion" }).click();
  await expect.poll(async () => (await jobs())[0].status, { timeout: 15_000 }).toBe("completed");
  const [next] = await jobs();
  expect(next).toMatchObject({ modelName: "ArtDiffusion", model: idOf("ArtDiffusion"), outcome: null });
  expect(next.provenance!.file).toContain("ArtDiffusion");
  expect(calls().slice(before).every((call) => call.includes("ArtDiffusion.safetensors"))).toBe(true);
  await expect(preview(page)).not.toContainText("The form is set to");

  // The form's own button uses the form's model, also after the settings of an older image were taken over.
  await page.getByRole("region", { name: "Recent images" }).getByRole("button", { name: /RealVisXL/ }).click();
  await preview(page).getByRole("button", { name: "Reuse settings" }).click();
  await expect(page.getByLabel("Model", { exact: true })).toHaveValue(idOf("RealVisXL"));
  await expect(preview(page)).not.toContainText("The form is set to");
  await page.getByLabel("Model", { exact: true }).selectOption({ label: "ArtDiffusion" });
  await page.getByRole("button", { name: "Generate", exact: true }).click();
  await expect.poll(async () => (await jobs()).length).toBe(3);
  expect((await jobs())[0].modelName).toBe("ArtDiffusion");
});

test("turning Local AI on again keeps the chosen model, and a lost file can't be chosen", async ({ page }) => {
  await page.goto(`${studio.url}/#/image`);
  const model = page.getByLabel("Model", { exact: true });
  for (const name of ["RealVisXL", "ArtDiffusion"]) {
    await model.selectOption({ label: name });
    await page.getByText("Demo", { exact: true }).click();
    await page.getByText("Local AI", { exact: true }).click();
    await expect(model).toHaveValue(idOf(name));
  }
  renameSync(at("models/RealVisXL.safetensors"), at("gone.safetensors"));
  await page.reload();
  await expect(model).toHaveValue(idOf("ArtDiffusion"));
  await expect(model.getByRole("option", { name: "RealVisXL (file missing)" })).toBeDisabled();
});
