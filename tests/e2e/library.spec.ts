import type { Page, Route } from "@playwright/test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { checkpointHead, fakeCheckpoint, TENSORS } from "../support/fakeCheckpoint";
import { fakeEngine } from "../support/fakeEngine";
import { fakeLora, LORA } from "../support/fakeLora";
import { FakeCivitai, FakeHub } from "../support/fakeRemote";
import { publishedSdxl, sdxlWorker } from "../support/sdxlWorker";
import { RECOMMENDED } from "../../src/lib/recommended";
import { SDXL } from "../../src/lib/server/hub/sdxl-local.cjs";
import { expect, generate, history, preview, prompt, StudioServer, test as base } from "./studio";

interface World {
  worker: ReturnType<typeof sdxlWorker>;
  studio: StudioServer;
  civitai: FakeCivitai;
  hub: FakeHub;
  home: string;
  calls: () => string[];
}

const PORCELAIN = "maker/porcelain-xl";
const BASE = "porcelain_1.0.safetensors";
const VAE = "porcelain_1.0_0.9vae.safetensors";
const FLUX = "0123456789abcdef0123456789abcdef01234567";
const NESTED = "text_encoder_2/model-00001-of-00002.safetensors";
const LONG = `${"a long folder/".repeat(14)}weights #1 ñ.safetensors`;

const test = base.extend<{ world: World; withKey: boolean }>({
  withKey: [true, { option: true }],
  world: async ({ withKey }, provide) => {
    const root = mkdtempSync(path.join(tmpdir(), "azulejo library "));
    const home = path.join(root, "home");
    const lora = (name: string, tensors = LORA.sdxl) => readFileSync(fakeLora(path.join(root, "source", `${name}.safetensors`), name, tensors));
    const civitai = await new FakeCivitai().start();
    civitai.models = [
      { id: 11, name: "emma", versions: [{ id: 111, name: "V1", files: [{ id: 1111, bytes: lora("one") }] }] },
      { id: 12, name: "emma", versions: [{ id: 121, name: "V1", files: [{ id: 1211, bytes: lora("two") }] }] },
      { id: 13, name: "sofia", versions: [{ id: 131, name: "V1", words: ["sofia style"], files: [{ id: 1311, bytes: lora("three") }] }] },
      { id: 14, name: "juana", versions: [{ id: 142, name: "V2", files: [] }, { id: 141, name: "V1", files: [{ id: 1411, bytes: lora("four") }] }] },
    ];
    const hub = await new FakeHub().start();
    hub.repos = [
      { id: "maker/vases", sha: "a".repeat(40), files: { "vase.safetensors": readFileSync(fakeCheckpoint(path.join(root, "vase.safetensors"))), "old.ckpt": 5000 } },
      { id: "black-forest-labs/FLUX.1-schnell", sha: FLUX, gated: "auto", files: { "ae.safetensors": 335304388, "flux1-schnell.safetensors": Buffer.from("gated"), [NESTED]: 5e9, [LONG]: 1e6 } },
      { id: "maker/more-vases", sha: "b".repeat(40), files: { "old.ckpt": 5000 } },
    ];
    const xl = (name: string) => readFileSync(fakeCheckpoint(path.join(root, "source", name), { ...TENSORS.sdxl, [name]: [20_000] }));
    hub.repos.push({ id: PORCELAIN, sha: "c".repeat(40), files: { [BASE]: xl(BASE), [VAE]: xl(VAE), "sd_xl_offset_example-lora_1.0.safetensors": lora("offset"), "unet/diffusion_pytorch_model.safetensors": 5e9, "vae/diffusion_pytorch_model.safetensors": 3e8 } });
    hub.repos.push({ id: SDXL.repository, sha: "d".repeat(40), files: { [SDXL.file]: publishedSdxl(TENSORS.sdxl), "sd_xl_base_1.0_0.9vae.safetensors": xl("0.9vae") } });
    const worker = sdxlWorker(path.join(root, "worker"), xl("the real one"));
    fakeCheckpoint(path.join(home, "Fooocus/models/blue xl.safetensors"), TENSORS.sdxl);
    writeFileSync(path.join(fakeLora(path.join(home, "Fooocus/models/loras/mine.safetensors"), "x"), "../sofia local.safetensors"), civitai.models[2].versions[0].files[0].bytes);
    fakeCheckpoint(path.join(home, "Downloads/x.safetensors"));
    writeFileSync(path.join(home, "Downloads/maker-civitai-loras.json"), JSON.stringify({ creator: "maker", models: [11, 12, 13].map((modelId) => ({ modelId, name: "x", url: `https://civitai.red/models/${modelId}/x` })) }));
    const engine = fakeEngine(path.join(root, "engine"));
    const studio = await StudioServer.start({ HOME: home, AZULEJO_ENGINE_DIR: engine, AZULEJO_RESOURCES_DIR: worker.resources, AZULEJO_CIVITAI_URL: civitai.url, CIVITAI_API_KEY: withKey ? civitai.key : "", AZULEJO_HUB_URL: hub.url, HF_TOKEN: "", AZULEJO_LORA_FOLDER: path.join(home, "Drive/LoRAs"), AZULEJO_MODEL_FOLDER: path.join(home, "Drive/Models") });
    await provide({ worker, studio, civitai, hub, home, calls: () => readFileSync(path.join(engine, "calls"), "utf8").trim().split("\n") });
    expect(studio.output).not.toContain(civitai.key);
    await studio.dispose();
    civitai.stop();
    hub.stop();
    rmSync(root, { recursive: true, force: true });
  },
});
// The page keeps asking for news: let what is on its way arrive before the studio is stopped.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "wait" }));

/** The list of models reads the start of files by itself. Anything more would be a download. */
const headsOnly = ({ storage }: FakeHub, repo: string) => {
  const asked = storage.requests.filter(({ path }) => path.startsWith(`/${repo}/`));
  return asked.length > 0 && asked.every(({ range }) => /^bytes=0-\d+$/.test(range ?? "") && Number(range!.slice(8)) < 512 * 1024);
};
const small = (seed: number) => readFileSync(fakeLora(path.join(mkdtempSync(path.join(tmpdir(), "azulejo lora ")), "x.safetensors"), `batch ${seed}`));
/** Ten missing LoRAs, one of them with a lookalike on this computer, as in the reported case. */
async function openReview(page: Page, { studio, civitai, home }: World) {
  civitai.models = Array.from({ length: 10 }, (_, at) => ({ id: 20 + at, name: `lora ${at}`, versions: [{ id: 200 + at, name: "V1", files: [{ id: 2000 + at, bytes: small(at) }] }] }));
  fakeLora(path.join(home, "Fooocus/models/loras/lora_3.safetensors"), "something else");
  await openWithModel(page, studio.url);
  await page.getByRole("button", { name: "Manage LoRAs…" }).click();
  await tab(page, "My Civitai LoRAs").click();
  await library(page).getByRole("button", { name: /^Install 10 missing LoRAs · / }).click();
  await expect(library(page).getByRole("list", { name: "Missing" }).getByRole("checkbox")).toHaveCount(10);
}
const approve = (page: Page) => library(page).getByRole("button", { name: /^Approve and install/ });
const missing = (page: Page) => library(page).getByRole("list", { name: "Missing" });
/** A click by the mouse at the middle of a button, whatever is there. */
async function clickAt(page: Page, button: ReturnType<typeof approve>, clicks = 1) {
  await button.scrollIntoViewIfNeeded();
  const { x, y, width, height } = (await button.boundingBox())!;
  await page.mouse.click(x + width / 2, y + height / 2, { clickCount: clicks });
}
/** Approvals the page sends, and optionally what happens to the first one. */
async function approvals(page: Page, first?: (route: Route) => Promise<void>) {
  const sent: unknown[] = [];
  await page.route(/\/api\/civitai\/plan$/, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    sent.push(route.request().postDataJSON());
    if (sent.length === 1 && first) return first(route);
    return route.continue();
  });
  return sent;
}

const library = (page: Page) => page.getByRole("dialog", { name: "Model Library" });
const tab = (page: Page, name: string) => library(page).getByRole("tab", { name });
const shot = async (page: Page, name: string) => void (process.env.AZULEJO_SHOTS && (await page.screenshot({ path: path.join(process.env.AZULEJO_SHOTS, `${name}.png`) })));

const applyMix = (page: Page) => library(page).getByRole("button", { name: "Apply to image" });
const loraCard = (page: Page, name: string) => library(page).getByRole("list", { name: "Local LoRAs" }).getByRole("listitem").filter({ hasText: name });

/** Local AI with the checkpoint that the scan finds. */
async function openWithModel(page: Page, url: string) {
  await page.goto(url);
  await page.getByRole("form").getByText("Local AI", { exact: true }).click();
  await page.getByRole("button", { name: "Open Model Library" }).click();
  await library(page).getByRole("button", { name: "Add and use blue xl" }).click();
  await expect(library(page)).toHaveCount(0);
  await expect(page.getByText("1024 × 1024 pixels")).toBeVisible();
}

test("Civitai: one approval installs the missing LoRAs, and history remembers what was used", async ({ page, world: { studio, civitai, calls } }) => {
  await openWithModel(page, studio.url);
  await page.getByRole("button", { name: "Manage LoRAs…" }).click();
  await tab(page, "My Civitai LoRAs").click();
  await expect(tab(page, "My Civitai LoRAs")).toHaveAttribute("aria-selected", "true");
  await expect(library(page).getByText("4 models, 5 versions, 4 files by maker")).toBeVisible();
  const install = library(page).getByRole("button", { name: /^Install 3 missing LoRAs · / });
  await expect(install).toBeVisible();
  await shot(page, "civitai");
  await install.click();
  await expect(library(page).getByRole("list", { name: "Missing" }).getByRole("checkbox")).toHaveCount(3);
  for (const text of ["Model 11, version 111, file 1111", "Model 12, version 121, file 1211"]) await expect(library(page).getByText(text)).toBeVisible();
  await expect(library(page).getByRole("list", { name: "Left out" })).toContainText("juana V2 (model 14): Civitai lists no adapter file");
  await library(page).getByRole("checkbox", { name: /juana V1/ }).uncheck();
  await shot(page, "review");
  expect(civitai.downloads).toBe(0);
  await library(page).getByRole("button", { name: /^Approve and install 2 LoRAs/ }).click();
  await expect(tab(page, "Downloads")).toHaveAttribute("aria-selected", "true");
  await expect(library(page).getByText("2 of 2 ready")).toBeVisible();
  await shot(page, "downloads");
  expect(civitai.downloads).toBe(2);

  await tab(page, "My Civitai LoRAs").click();
  await expect(library(page).getByRole("button", { name: /^Install 1 missing LoRA · / })).toBeVisible();
  await library(page).getByRole("button", { name: "Add sofia V1, model 13" }).click();
  await library(page).getByRole("button", { name: "Add emma V1, model 12" }).click();
  await page.keyboard.press("Escape");

  await prompt(page).fill("a portrait");
  const words = page.getByRole("button", { name: "Insert trigger words: sofia style" });
  await words.click();
  await words.click();
  await expect(prompt(page)).toHaveValue("a portrait, sofia style");
  await page.getByLabel("Strength of sofia V1").fill("0.65");
  await page.getByLabel("Strength of emma V1").fill("1.5");
  await page.getByRole("button", { name: "Reset emma V1" }).click();
  await shot(page, "form");
  await generate(page).click();
  await expect(history(page)).toHaveAttribute("data-status", "completed");
  expect(calls()[0]).toMatch(/\|a portrait, sofia style<lora:a01:0\.65><lora:a02:0\.8>\|/);

  // Offline, after a restart.
  civitai.stop();
  await studio.stop();
  await studio.launch();
  await page.reload();
  await expect(preview(page).getByText("LoRAs: sofia V1 at 0.65, emma V1 at 0.80")).toBeVisible();
  await preview(page).getByText("Files used").click();
  await expect(preview(page).getByText(/Civitai model 12, version 121, SHA-256 [0-9a-f]{64}, 7 weights applied/)).toBeVisible();
  await shot(page, "history");
  await preview(page).getByRole("button", { name: "Reuse settings" }).click();
  await expect(page.getByLabel("Strength of sofia V1")).toHaveValue("0.65");
  await page.getByLabel("Enable emma V1").uncheck();
  await generate(page).click();
  await expect(history(page)).toHaveCount(2);
  await expect(history(page).first()).toHaveAttribute("data-status", "completed");
  expect(calls()[1]).toMatch(/<lora:a01:0\.65>\|/);
});

test("Civitai: a missing or unsuitable LoRA blocks the image and says why", async ({ page, world: { studio, home } }) => {
  await openWithModel(page, studio.url);
  await page.getByRole("button", { name: "Model Library" }).click();
  await library(page).getByRole("button", { name: "Open Local LoRAs" }).click();
  await library(page).getByRole("button", { name: "Add LoRA mine" }).click();
  await applyMix(page).click();
  await expect(library(page)).toHaveCount(0); // it covers the form until the server has answered
  await prompt(page).fill("x");
  await generate(page).click();
  await expect(history(page)).toHaveAttribute("data-status", "completed");

  rmSync(path.join(home, "Fooocus/models/loras/mine.safetensors"));
  await page.reload();
  await preview(page).getByRole("button", { name: "Reuse settings" }).click();
  await expect(page.getByText(/Settings copied, but this is missing: the LoRA mine \(SHA-256/)).toBeVisible();
  await expect(generate(page)).toBeDisabled();
  await page.getByRole("button", { name: "Remove mine" }).click();
  await expect(generate(page)).toBeEnabled();
  await prompt(page).fill("x <lora:/etc/passwd:1>");
  await generate(page).click();
  await expect(page.getByText(/contains a <lora:…> tag/)).toBeVisible();
  await expect(history(page)).toHaveCount(1);
});

test("Hugging Face: search, review, download and use a model", async ({ page, world: { studio, hub } }) => {
  await openWithModel(page, studio.url);
  await page.getByRole("button", { name: "Model Library" }).click();
  await tab(page, "Installed").press("ArrowRight");
  await expect(tab(page, "Hugging Face")).toBeFocused();
  await library(page).getByRole("searchbox", { name: "Search Hugging Face" }).fill("vases");
  await page.keyboard.press("Enter");
  await expect(library(page).getByRole("button", { name: "Open maker/vases" })).toBeVisible();
  await expect(library(page).getByText("maker/more-vases")).toHaveCount(0);
  await library(page).getByRole("button", { name: "Open maker/vases" }).click();
  await expect(library(page).getByText(/can contain programs/)).toBeVisible();
  await shot(page, "repository");
  await library(page).getByRole("button", { name: "Download to Local Models: vase.safetensors" }).click();
  await expect(library(page).getByText("a".repeat(40))).toBeVisible();
  await shot(page, "plan");
  await library(page).getByRole("button", { name: "Back" }).click();
  expect(hub.storage.requests.every(({ range }) => range)).toBe(true); // looking downloads nothing
  await library(page).getByRole("button", { name: "Download to Local Models: vase.safetensors" }).click();
  await library(page).getByRole("button", { name: "Confirm download" }).click();
  await library(page).getByRole("button", { name: "Use model vase" }).click();
  await expect(page.getByText("512 × 512 pixels")).toBeVisible();
  await expect(history(page)).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("512 × 512 pixels")).toBeVisible();
});

const published = ({ hub }: World, name = BASE) => hub.repos.find(({ id }) => id === PORCELAIN)!.files[name] as Buffer;
const primary = (page: Page, name = BASE) => library(page).getByRole("button", { name: `Download to Local Models: ${name}`, exact: true });
const confirm = (page: Page) => library(page).getByRole("button", { name: "Confirm download" });
const saved = (home: string, name = BASE) => path.join(home, "Drive/Models/maker--porcelain-xl", name);
async function openPorcelain(page: Page, url: string) {
  await openWithModel(page, url);
  await page.getByRole("button", { name: "Model Library" }).click();
  await tab(page, "Hugging Face").click();
  await library(page).getByRole("searchbox", { name: "Search Hugging Face" }).fill(PORCELAIN);
  await page.keyboard.press("Enter");
  await expect(primary(page)).toBeVisible();
}

for (const how of ["mouse", "keyboard"] as const) {
  test(`checkpoint: download, install, use and restart offline, by ${how}`, async ({ page, context, world }) => {
    const { studio, hub, home, calls } = world;
    const tabs: Page[] = [];
    await openPorcelain(page, studio.url);
    context.on("page", (opened) => tabs.push(opened));
    const sent: string[] = [];
    page.on("request", (request) => void (request.method() !== "GET" && /\/(api|desktop)\//.test(request.url()) && sent.push(new URL(request.url()).pathname)));
    const files = library(page).getByRole("list", { name: "Files" });
    await expect(files.getByRole("button", { name: /^Download to Local Models/ })).toHaveCount(2); // not for the LoRA or the parts
    await expect(files.getByRole("link", { name: BASE, exact: true })).toHaveAttribute("href", `https://huggingface.co/${PORCELAIN}/blob/${"c".repeat(40)}/${BASE}`);
    const more = files.getByRole("button", { name: `More for ${BASE}` });
    const browser = files.getByRole("link", { name: `Download in browser: ${BASE}` });
    await expect(browser).toHaveCount(0);
    await shot(page, `checkpoint-files-${how}`);
    if (how === "mouse") await more.click();
    else await more.press("Enter");
    await expect(browser).toHaveAttribute("href", `https://huggingface.co/${PORCELAIN}/resolve/${"c".repeat(40)}/${BASE}?download=true`);
    await expect(files.getByRole("button", { name: `Copy download link for ${BASE}` })).toBeVisible();
    await shot(page, `checkpoint-more-${how}`);
    await page.keyboard.press("Escape");
    await expect(browser).toHaveCount(0);
    await expect(more).toBeFocused();

    const press = async (button: ReturnType<typeof confirm>) => {
      if (how === "mouse") return clickAt(page, button, 2);
      await button.focus();
      await page.keyboard.press("Enter");
      await page.keyboard.press("Enter");
    };
    if (how === "mouse") await clickAt(page, primary(page));
    else await primary(page).press("Enter");
    const size = published(world).length;
    await expect(library(page).getByRole("heading", { name: `Download ${BASE}?` })).toBeFocused();
    await expect(library(page).getByText(`${size.toLocaleString("en")} bytes`)).toBeVisible();
    await expect(library(page).getByText(saved(home), { exact: true })).toBeVisible();
    await expect(library(page).getByText(/is available|kept free/)).toBeVisible();
    await shot(page, `checkpoint-review-${how}`);
    expect(sent).toEqual([]);
    expect(existsSync(path.join(home, "Drive"))).toBe(false); // nothing before the confirmation

    hub.behave(BASE, { hold: 10_000 });
    await press(confirm(page));
    await expect(tab(page, "Downloads")).toHaveAttribute("aria-selected", "true");
    const row = library(page).getByRole("list", { name: "Downloads" }).getByRole("listitem");
    await expect(row).toHaveCount(1);
    await expect(row.getByRole("progressbar")).toHaveAttribute("value", "10000");
    await expect(row).toContainText(`(${Math.floor(1e6 / size)}%)`);
    expect(sent.filter((each) => each === "/api/local/downloads")).toHaveLength(1);
    await shot(page, `checkpoint-progress-${how}`);
    await tab(page, "Hugging Face").click();
    await library(page).getByRole("searchbox", { name: "Search Hugging Face" }).fill(PORCELAIN);
    await page.keyboard.press("Enter");
    await library(page).getByRole("button", { name: `Show ${BASE} in Downloads` }).click();
    await row.getByRole("button", { name: `Pause ${BASE}` }).click();
    await expect(row).toContainText("Paused");

    // The app closes in between.
    await studio.stop();
    await studio.launch();
    hub.behave(BASE, {});
    await page.reload();
    await page.getByRole("button", { name: "Model Library" }).click();
    await tab(page, "Downloads").click();
    await row.getByRole("button", { name: `Resume ${BASE}` }).click();
    await expect(row).toContainText("Installed");
    expect(hub.storage.requests.at(-1)!.range).toBe("bytes=10000-");
    expect(readFileSync(saved(home)).equals(published(world))).toBe(true);
    await shot(page, `checkpoint-installed-${how}`);

    // Only the exact file counts as installed, not its neighbour.
    await tab(page, "Hugging Face").click();
    await library(page).getByRole("searchbox", { name: "Search Hugging Face" }).fill(PORCELAIN);
    await page.keyboard.press("Enter");
    await expect(primary(page, VAE)).toBeVisible();
    await expect(files.getByText("Installed", { exact: true })).toHaveCount(1);
    const use = files.getByRole("button", { name: `Use model ${BASE}` });
    await shot(page, `checkpoint-use-${how}`);
    if (how === "mouse") await use.click();
    else await use.press("Enter");
    await expect(library(page)).toHaveCount(0);
    const model = page.getByLabel("Model", { exact: true });
    await expect(model.locator("option:checked")).toHaveText(/^porcelain_1\.0/);
    await expect(history(page)).toHaveCount(0); // installing and choosing made no image

    hub.stop();
    await studio.stop();
    await studio.launch();
    await page.reload();
    await expect(model.locator("option:checked")).toHaveText(/^porcelain_1\.0/);
    await prompt(page).fill("a vase");
    await generate(page).click();
    await expect(history(page)).toHaveAttribute("data-status", "completed");
    expect(calls()).toHaveLength(1);
    expect(calls()[0].split("|")).toContain(saved(home));
    expect(tabs).toEqual([]); // no browser window at any point
  });
}

for (const how of ["mouse", "keyboard"] as const) {
  test(`SDXL: the bundled worker installs it from the app, by ${how}`, async ({ page, context, world }) => {
    const { studio, hub, home, worker, calls } = world;
    const tabs: Page[] = [];
    const target = path.join(home, "Drive/Models", SDXL.file);
    await openWithModel(page, studio.url);
    context.on("page", (opened) => tabs.push(opened));
    const openRepo = async () => {
      await tab(page, "Hugging Face").click();
      await library(page).getByRole("button", { name: SDXL.repository }).click();
    };
    const press = async (button: ReturnType<typeof confirm>) => {
      if (how === "mouse") return clickAt(page, button, 2);
      await button.focus();
      await page.keyboard.press("Enter");
      await page.keyboard.press("Enter");
    };
    await page.getByRole("button", { name: "Model Library" }).click();
    await openRepo();
    await expect(primary(page, "sd_xl_base_1.0_0.9vae.safetensors")).toBeVisible();
    await shot(page, `sdxl-files-${how}`);
    if (how === "mouse") await clickAt(page, primary(page, SDXL.file));
    else await primary(page, SDXL.file).press("Enter");
    await expect(library(page).getByText("6.94 GB (6,938,078,334 bytes)")).toBeVisible();
    await expect(library(page).getByText(SDXL.sha256)).toBeVisible();
    await expect(library(page).getByText(target, { exact: true })).toBeVisible();
    await shot(page, `sdxl-review-${how}`);
    expect(worker.requests()).toEqual([]);

    worker.mode("slow");
    await press(confirm(page));
    const row = library(page).getByRole("list", { name: "Downloads" }).getByRole("listitem");
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(/Downloading\. \d.* of 6\.94 GB \([1-9]\d*%\)/);
    await shot(page, `sdxl-progress-${how}`);
    await press(row.getByRole("button", { name: `Pause ${SDXL.file}` }));
    await expect(row).toContainText("Paused");
    expect(worker.requests()).toEqual([0]);

    await studio.stop();
    await studio.launch();
    worker.mode("ok");
    await page.reload();
    await page.getByRole("button", { name: "Model Library" }).click();
    await tab(page, "Downloads").click();
    await expect(row).toContainText("Paused");
    expect(worker.requests()).toHaveLength(1);
    await press(row.getByRole("button", { name: `Resume ${SDXL.file}` }));
    await expect(row).toContainText("Installed");
    await shot(page, `sdxl-installed-${how}`);
    expect(worker.requests()).toHaveLength(2);
    expect(worker.requests()[1]).toBeGreaterThan(0);
    expect(readFileSync(target).equals(worker.bytes)).toBe(true);
    expect(headsOnly(hub, SDXL.repository)).toBe(true);

    await openRepo();
    const use = library(page).getByRole("button", { name: `Use model ${SDXL.file}` });
    await shot(page, `sdxl-use-${how}`);
    if (how === "mouse") await use.click();
    else await use.press("Enter");
    const model = page.getByLabel("Model", { exact: true }).locator("option:checked");
    await expect(model).toHaveText(/^sd_xl_base_1\.0/);
    await expect(history(page)).toHaveCount(0);

    hub.stop();
    await studio.stop();
    await studio.launch();
    await page.reload();
    await expect(model).toHaveText(/^sd_xl_base_1\.0/);
    await prompt(page).fill("a vase");
    await generate(page).click();
    await expect(history(page)).toHaveAttribute("data-status", "completed");
    expect(calls()).toHaveLength(1);
    expect(calls()[0].split("|")).toContain(target);
    expect(tabs).toEqual([]);
  });
}

test("checkpoint: the same model under another name is offered instead of a download", async ({ page, world }) => {
  const mine = path.join(world.home, "Fooocus/models/my favourite.safetensors");
  await openPorcelain(page, world.studio.url);
  writeFileSync(mine, published(world));
  await primary(page).click();
  await expect(library(page).getByRole("heading", { name: "You already have this model" })).toBeVisible();
  await expect(library(page).getByText(mine)).toBeVisible();
  await expect(confirm(page)).toHaveCount(0);
  await shot(page, "checkpoint-existing");
  await library(page).getByRole("button", { name: "Use existing model" }).click();
  await expect(page.getByLabel("Model", { exact: true }).locator("option:checked")).toHaveText(/^my favourite/);
  expect(headsOnly(world.hub, PORCELAIN)).toBe(true);
  expect(existsSync(path.join(world.home, "Drive"))).toBe(false);
});

test("checkpoint: imports a file that the browser downloaded, in place or as a copy", async ({ page, world }) => {
  const { studio, home } = world;
  const picked = path.join(home, "Downloads", "porcelain_1.0 (1).safetensors");
  let choose: string | null = null;
  // The desktop shell's part: it adds the path that was picked in its own window.
  await page.route("**/desktop/import-model", async (route) => {
    if (!choose) return route.fulfill({ status: 204 });
    const response = await fetch(`${studio.url}/api/hub/import`, { method: "POST", headers: { "content-type": "application/json", "x-azulejo-picked": "1" }, body: JSON.stringify({ ...route.request().postDataJSON(), path: choose }) });
    await route.fulfill({ status: response.status, json: await response.json() });
  });
  await openPorcelain(page, studio.url);
  await primary(page).click();
  const pick = library(page).getByRole("button", { name: "Import downloaded file…" });
  await pick.click();
  await expect(library(page).getByRole("alert")).toHaveText("No file was chosen.");
  choose = picked;
  writeFileSync(picked, published(world, VAE)); // the lookalike
  await pick.click();
  await expect(library(page).getByRole("alert")).toContainText(/isn't porcelain_1\.0\.safetensors|checksum/);
  writeFileSync(picked, published(world));
  await pick.click();
  const offer = library(page).getByRole("region", { name: "Downloaded file" });
  await expect(offer).toContainText(picked);
  await offer.scrollIntoViewIfNeeded();
  await shot(page, "checkpoint-import");
  await offer.getByRole("button", { name: "Copy to the checkpoints folder" }).click();
  await expect(library(page).getByText(/Copied from/)).toBeVisible();
  await library(page).getByRole("button", { name: "Use model porcelain_1.0" }).click();
  await expect(page.getByLabel("Model", { exact: true }).locator("option:checked")).toHaveText(/^porcelain_1\.0/);
  for (const file of [picked, saved(home)]) expect(readFileSync(file).equals(published(world))).toBe(true);

  await page.getByRole("button", { name: "Model Library" }).click();
  await tab(page, "Hugging Face").click();
  await library(page).getByRole("searchbox", { name: "Search Hugging Face" }).fill(PORCELAIN);
    await page.keyboard.press("Enter");
  await primary(page, VAE).click();
  writeFileSync(picked, published(world, VAE));
  await pick.click();
  await offer.getByRole("button", { name: "Use it where it is" }).click();
  await expect(library(page)).toHaveCount(0);
  await expect(page.getByLabel("Model", { exact: true }).locator("option:checked")).toHaveText(/^porcelain_1\.0 \(1\)/);
  expect(existsSync(saved(home, VAE))).toBe(false);
});

test("checkpoint: conflicts, bad content, refusals and a missing drive are explained", async ({ page, world }) => {
  const { hub, home, studio } = world;
  await openPorcelain(page, studio.url);
  mkdirSync(path.dirname(saved(home)), { recursive: true });
  writeFileSync(saved(home), "mine");
  await primary(page).click();
  await expect(library(page).getByText(/Another file there is already called porcelain_1\.0\.safetensors/)).toBeVisible();

  await library(page).getByText("Save checkpoints in").click();
  const field = library(page).getByLabel("Folder for checkpoints");
  for (const [bad, reason] of [["/media/azulejo-no-such-drive/Models", /isn't connected/], [path.join(home, "Drive/LoRAs"), /is for LoRAs/]] as const) {
    await field.fill(bad);
    await library(page).getByRole("button", { name: "Save", exact: true }).click();
    await expect(library(page).getByRole("alert")).toHaveText(reason);
  }
  await shot(page, "checkpoint-folder");
  const chosen = path.join(home, "Other drive");
  await field.fill(chosen);
  await library(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect(library(page).getByText(path.join(chosen, "maker--porcelain-xl", BASE), { exact: true })).toBeVisible();
  hub.behave(BASE, { corrupt: true });
  await confirm(page).click();
  const row = library(page).getByRole("list", { name: "Downloads" }).getByRole("listitem");
  await expect(row).toContainText(/didn't match its published checksum/);
  hub.behave(BASE, { page: true });
  await row.getByRole("button", { name: `Retry ${BASE}` }).click();
  await expect(row).toContainText(/web page/);
  await shot(page, "checkpoint-refused");

  renameSync(chosen, `${chosen} unplugged`);
  await row.getByRole("button", { name: `Retry ${BASE}` }).click();
  await expect(library(page).getByRole("alert")).toContainText(/isn't available/);
  expect(existsSync(chosen)).toBe(false);
  await tab(page, "Hugging Face").click();
  await library(page).getByRole("searchbox", { name: "Search Hugging Face" }).fill(PORCELAIN);
    await page.keyboard.press("Enter");
  await primary(page, VAE).click();
  await expect(library(page).getByText(/isn't available\. Connect its drive, or choose another folder/).first()).toBeVisible();
  await expect(confirm(page)).toBeDisabled();
  await shot(page, "checkpoint-no-drive");
  renameSync(`${chosen} unplugged`, chosen);
  await tab(page, "Downloads").click();
  hub.behave(BASE, {});
  await row.getByRole("button", { name: `Retry ${BASE}` }).click();
  await expect(row).toContainText("Installed");
  await row.getByRole("button", { name: `Clear ${BASE}` }).click();
  await expect(row).toHaveCount(0);
  expect(readFileSync(saved(home), "utf8")).toBe("mine");
});

test.describe("without a key", () => {
  test.use({ withKey: false });
  for (const [width, height] of [[1258, 871], [1280, 720]]) {
    test(`review: the button asks for the key and comes back, at ${width} × ${height}`, async ({ page, world }) => {
      await page.setViewportSize({ width, height });
      await openReview(page, world);
      const button = approve(page);
      const reason = library(page).getByText(/Civitai needs your API key first/);
      await expect(button).toBeEnabled();
      await expect(reason).toBeInViewport({ ratio: 1 });
      await expect(button).toBeInViewport({ ratio: 1 });
      await expect(button).toHaveAccessibleDescription(/Civitai needs your API key first/);
      await shot(page, `needs-key-${height}`);

      // The last row can be scrolled clear of the buttons.
      const last = library(page).getByRole("list", { name: "Left out" });
      await missing(page).hover();
      await page.mouse.wheel(0, 5000);
      await expect(last).toBeInViewport({ ratio: 1 });
      const row = (await last.boundingBox())!;
      expect(row.y + row.height).toBeLessThanOrEqual((await reason.boundingBox())!.y);

      const sent = await approvals(page);
      const saved: unknown[] = [];
      await page.route("**/desktop/civitai-key", (route) => {
        saved.push(route.request().postDataJSON());
        return saved.length === 1 ? route.fulfill({ status: 422, json: { error: "Civitai didn't accept this key." } }) : route.fulfill({ json: { keyring: true } });
      });
      const dialog = page.getByRole("dialog", { name: "Civitai API key" });
      await clickAt(page, button);
      const input = dialog.getByLabel("API key", { exact: true });
      await expect(input).toBeFocused();
      await expect(input).toHaveAttribute("type", "password");
      await expect(dialog.getByRole("link", { name: /Create a key/ })).toHaveAttribute("href", "https://civitai.com/user/account/security");
      await shot(page, `key-${height}`);
      await page.keyboard.press("Enter");
      await expect(dialog.getByRole("alert")).toHaveText("Paste your key first.");
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(page.locator("dialog[aria-labelledby=key-title]")).toHaveCount(0); // hidden comes a moment before gone
      await expect(button).toBeFocused();
      expect(saved).toEqual([]);

      await page.keyboard.press("Enter");
      await input.fill("wrong-key");
      await dialog.getByRole("button", { name: "Save and validate" }).click();
      await expect(dialog.getByRole("alert")).toHaveText("Civitai didn't accept this key.");
      await input.fill("right-key");
      await page.keyboard.press("Enter");
      await expect(dialog).toHaveCount(0);
      await expect(library(page).getByText(/Key accepted. It is encrypted/)).toBeVisible();
      await expect(button).toBeFocused();
      expect(saved).toEqual([{ key: "wrong-key" }, { key: "right-key" }]);
      expect(await page.content()).not.toContain("right-key");
      expect(sent).toEqual([]);
      expect(world.civitai.downloads).toBe(0);
    });
  }
});

test("review: a double click starts exactly the reviewed files, once", async ({ page, world }) => {
  await page.setViewportSize({ width: 1258, height: 871 });
  await openReview(page, world);
  await expect(library(page).getByText(/similar name/)).toContainText("doesn’t affect");
  await missing(page).getByRole("checkbox", { name: /lora 9 V1/ }).uncheck();
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const sent = await approvals(page, async (route) => (await held, route.continue()));
  await expect(approve(page)).toHaveText(/^Approve and install 9 LoRAs · /);
  await shot(page, "ready");
  expect(world.civitai.downloads).toBe(0);
  await clickAt(page, approve(page), 2);
  const starting = library(page).getByRole("button", { name: "Starting…" });
  await expect(starting).toBeDisabled();
  await clickAt(page, starting);
  release();
  await expect(library(page).getByText("9 of 9 ready")).toBeVisible();
  expect(sent).toMatchObject([{ items: Array.from({ length: 9 }, (_, at) => ({ fileId: 2000 + at })) }]);
  expect(world.civitai.downloads).toBe(9);
});

for (const key of ["Enter", "Space"]) {
  test(`review: ${key} starts the batch`, async ({ page, world }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await openReview(page, world);
    const sent = await approvals(page);
    await library(page).getByRole("button", { name: "Back" }).focus();
    await page.keyboard.press("Tab");
    await expect(approve(page)).toBeFocused();
    await page.keyboard.press(key);
    await expect(tab(page, "Downloads")).toBeFocused();
    await expect(library(page).getByText("10 of 10 ready")).toBeVisible();
    expect(sent).toHaveLength(1);
    expect(world.civitai.downloads).toBe(10);
  });
}

test("review: follows the selection and the folder, and keeps choices", async ({ page, world }) => {
  await openReview(page, world);
  for (const box of await missing(page).getByRole("checkbox").all()) await box.uncheck();
  await expect(approve(page)).toBeDisabled();
  await expect(approve(page)).toHaveAccessibleDescription(/Select at least one/);
  await missing(page).getByRole("checkbox", { name: /lora 1 V1/ }).check();
  await missing(page).getByRole("checkbox", { name: /lora 2 V1/ }).check();
  await expect(approve(page)).toBeEnabled();

  // A file in the way is a real conflict, unlike a similar name elsewhere.
  const folder = path.join(world.home, "my loras");
  mkdirSync(path.join(folder, "civitai--21-201"), { recursive: true });
  writeFileSync(path.join(folder, "civitai--21-201/lora 1.safetensors"), "mine");
  await library(page).getByText("Save LoRAs in").click();
  await library(page).getByLabel("Folder for LoRAs").fill(folder);
  await library(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect(approve(page)).toHaveAccessibleDescription(/already a different file.*won’t be replaced/);
  await expect(approve(page)).toBeDisabled();
  await library(page).getByRole("button", { name: "Review conflicts" }).click();
  await expect(missing(page).getByRole("checkbox", { name: /lora 1 V1/ })).toBeFocused();
  await page.keyboard.press("Space");
  await expect(approve(page)).toHaveText(/install 1 LoRA · /);
  await tab(page, "Installed").click();
  await tab(page, "My Civitai LoRAs").click();
  await library(page).getByRole("button", { name: /^Install 10 missing/ }).click();
  await expect(approve(page)).toHaveText(/install 1 LoRA · /);
  await approve(page).click();
  await expect(library(page).getByText("Ready.", { exact: false }).first()).toBeVisible();
  expect(readFileSync(path.join(folder, "civitai--21-201/lora 1.safetensors"), "utf8")).toBe("mine");
  expect(world.civitai.downloads).toBe(1);
});

test("review: a failed start says so next to the button, and can be tried again", async ({ page, world }) => {
  await openReview(page, world);
  const sent = await approvals(page, (route) => route.fulfill({ status: 500, json: { error: "The disk is on strike." } }));
  await approve(page).click();
  await expect(library(page).getByRole("alert")).toContainText("The disk is on strike.");
  await expect(library(page).getByRole("alert")).toBeInViewport({ ratio: 1 });
  expect(world.civitai.downloads).toBe(0);
  await approve(page).click();
  await expect(library(page).getByText("10 of 10 ready")).toBeVisible();
  expect(sent).toHaveLength(2);
  expect(world.civitai.downloads).toBe(10);
});

test("downloads: show how far they are, and how long they still take", async ({ page, world }) => {
  await openReview(page, world);
  const state = { ...(await (await page.request.get(`${world.studio.url}/api/local`)).json()) };
  const item = (id: string, status: string, received: number, speed: number) => ({ id, kind: "lora", title: id, repo: "civitai/1-1", revision: "x", file: "x", target: "/x", size: 200e6, status, message: null, model: null, received, speed });
  state.downloads = [item("one", "done", 200e6, 0), item("two", "downloading", 100e6, 5e6), item("three", "queued", 0, 0)];
  await page.route(/\/api\/(local|civitai\/plan)$/, (route) => route.fulfill({ json: state }));
  await approve(page).click();
  await expect(library(page).getByText("300.0 MB of 600.0 MB, 5.0 MB per second, about 60 seconds left")).toBeVisible();
  await expect(library(page).getByText("100.0 MB of 200.0 MB (50%), 5.0 MB per second, about 20 seconds left")).toBeVisible();
  await expect(library(page).getByRole("progressbar", { name: "Overall progress" })).toHaveAttribute("value", "300000000");
  await shot(page, "progress");
});

test("review: notices that a batch started although its answer got lost", async ({ page, world }) => {
  await openReview(page, world);
  const sent = await approvals(page, async (route) => (await route.fetch(), route.abort()));
  await approve(page).click();
  await expect(library(page).getByText("10 of 10 ready")).toBeVisible();
  expect(sent).toHaveLength(1);
  expect(world.civitai.downloads).toBe(10);
});

test("the library fits a phone", async ({ page, world: { studio } }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openWithModel(page, studio.url);
  await page.getByRole("button", { name: "Manage LoRAs…" }).click();
  await expect(library(page).getByRole("button", { name: "Add LoRA mine" })).toBeVisible();
  await shot(page, "phone-loras");
  expect(await library(page).evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await tab(page, "My Civitai LoRAs").click();
  await library(page).getByRole("button", { name: /^Install 3/ }).click();
  await shot(page, "phone");
  expect(await library(page).evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
});

async function openRepository(page: Page, url: string, id: string) {
  await openWithModel(page, url);
  await page.getByRole("button", { name: "Model Library" }).click();
  await tab(page, "Hugging Face").click();
  await library(page).getByRole("searchbox", { name: "Search Hugging Face" }).fill(id);
  await page.keyboard.press("Enter");
}
const flux = (view: string, file: string, end = "") => `https://huggingface.co/black-forest-labs/FLUX.1-schnell/${view}/${FLUX}/${file}${end}`;
const scrolled = (page: Page) => page.locator("#library-body").evaluate((node) => node.scrollTop);

for (const [width, height] of [[1258, 871], [1280, 720]]) {
  test.describe(`Hugging Face links at ${width} × ${height}`, () => {
    test.use({ viewport: { width, height }, permissions: ["clipboard-read", "clipboard-write"] });

    test("in the web version: file pages, downloads, copying and access", async ({ page, world: { studio, hub } }) => {
      // Stands in for the browser's new tab: writes down what would open.
      await page.addInitScript(() => {
        const opened: unknown[] = ((window as unknown as { opened: unknown[] }).opened = []);
        window.addEventListener("click", (event) => {
          const link = (event.target as Element).closest("a");
          if (!link || event.defaultPrevented) return;
          event.preventDefault();
          opened.push([link.href, link.target, link.rel]);
        });
      });
      const opened = () => page.evaluate(() => (window as unknown as { opened: string[][] }).opened);
      await openRepository(page, studio.url, "black-forest-labs/FLUX.1-schnell");
      const shown = library(page);
      await expect(shown.getByRole("list", { name: "Files" }).getByRole("listitem")).toHaveCount(4);
      await expect(shown.getByText(/Hugging Face asks you to sign in/)).toBeVisible();
      await expect(shown.getByText("Needs access. Request it on the model's page first.")).toHaveCount(3); // still can't be installed
      await expect(shown.getByRole("button", { name: /^Choose/ })).toHaveCount(0);
      await expect(shown.getByRole("link", { name: "Sign in", exact: true })).toHaveAttribute("href", "https://huggingface.co/login");
      await expect(shown.getByRole("link", { name: "Request access", exact: true })).toHaveAttribute("href", "https://huggingface.co/black-forest-labs/FLUX.1-schnell");
      await shot(page, `links-${height}`);

      const long = LONG.split("/").map(encodeURIComponent).join("/");
      for (const [file, encoded] of [["ae.safetensors", "ae.safetensors"], [NESTED, NESTED], [LONG, long]]) {
        await expect(shown.getByRole("link", { name: file, exact: true })).toHaveAttribute("href", flux("blob", encoded));
        await expect(shown.getByRole("link", { name: `Download in browser: ${file}`, exact: true })).toHaveAttribute("href", flux("resolve", encoded, "?download=true"));
        await shown.getByRole("button", { name: `Copy download link for ${file}`, exact: true }).click();
        await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(flux("resolve", encoded, "?download=true"));
      }
      await expect(shown.getByText("Link copied.")).toHaveCount(1);
      expect(await shown.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
      expect(await opened()).toEqual([]);

      const download = shown.getByRole("link", { name: "Download in browser: ae.safetensors" });
      await download.scrollIntoViewIfNeeded();
      const before = await scrolled(page);
      await download.dblclick(); // once per request, not per click
      await shown.getByRole("link", { name: "ae.safetensors", exact: true }).focus();
      await page.keyboard.press("Enter");
      await page.keyboard.press("Tab");
      await expect(shown.getByRole("button", { name: "Copy download link for ae.safetensors" })).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(download).toBeFocused();
      const tab = ["_blank", "noopener noreferrer"];
      expect(await opened()).toEqual([[flux("resolve", "ae.safetensors", "?download=true"), ...tab], [flux("blob", "ae.safetensors"), ...tab]]);
      expect(await scrolled(page)).toBe(before);
      await expect(shown).toBeVisible();
      expect(hub.storage.requests.every(({ range }) => range)).toBe(true); // only checked
      expect((await (await page.request.get(`${studio.url}/api/local`)).json()).downloads).toEqual([]);
    });

    test.describe("in the app", () => {
      test.use({ userAgent: "Mozilla/5.0 Chrome/150.0.0.0 Electron/45.8.2 Safari/537.36" });
      test("the shell gets the parts of a link, and a failure offers the address", async ({ page, world: { studio, hub } }) => {
        const asked: unknown[] = [];
        let works = true;
        await page.route("**/desktop/open-link", (route) => {
          asked.push(route.request().postDataJSON());
          return works ? route.fulfill({ status: 204 }) : route.fulfill({ status: 502, json: { error: "Your browser couldn’t be opened. Copy the link and paste it into a browser." } });
        });
        await openRepository(page, studio.url, "black-forest-labs/FLUX.1-schnell");
        const shown = library(page);
        const row = shown.getByRole("listitem").filter({ has: page.getByRole("link", { name: NESTED, exact: true }) });
        const download = row.getByRole("link", { name: /^Download in browser/ });
        await download.scrollIntoViewIfNeeded();
        const before = await scrolled(page);
        await download.dblclick();
        await expect(row.getByRole("status")).toContainText("Sent to your browser");
        const target = { repo: "black-forest-labs/FLUX.1-schnell", revision: FLUX, path: NESTED };
        expect(asked).toEqual([{ action: "download", ...target }]);

        works = false;
        await row.getByRole("link", { name: NESTED, exact: true }).press("Enter");
        await expect(row.getByRole("status")).toContainText("couldn’t be opened");
        await shot(page, `links-failed-${height}`);
        await row.getByRole("button", { name: "Copy link" }).click();
        expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(flux("blob", NESTED));
        await shown.getByRole("link", { name: "Sign in", exact: true }).click();
        await shown.getByRole("link", { name: "Request access", exact: true }).click();
        await expect.poll(() => asked.slice(1)).toEqual([{ action: "page", ...target }, { action: "sign-in" }, { action: "model", repo: target.repo }]);
        await expect(shown).toBeVisible();
        expect(await scrolled(page)).toBe(before);
        expect(page.context().pages()).toHaveLength(1);
        expect(hub.storage.requests.every(({ range }) => range)).toBe(true);
      });
    });
  });
}

test("Hugging Face: sign-in and access stay reachable when a repository can't be listed", async ({ page, world: { studio, hub } }) => {
  await openRepository(page, studio.url, "someone/unknown-model");
  const failed = library(page).getByRole("region", { name: "someone/unknown-model" });
  await expect(library(page).getByRole("alert")).toContainText("doesn't allow access");
  await expect(failed.getByRole("link", { name: "Request access" })).toHaveAttribute("href", "https://huggingface.co/someone/unknown-model");
  await expect(failed.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "https://huggingface.co/login");
  await expect(library(page).getByRole("button", { name: "Refresh catalog" })).toBeEnabled();
  await library(page).getByRole("group", { name: "Filters" }).getByLabel("Show").selectOption("access");
  hub.stop();
  await library(page).getByRole("button", { name: "black-forest-labs/FLUX.1-schnell" }).click();
  await expect(library(page).getByRole("alert")).toContainText("can't be reached");
  await expect(library(page).getByRole("link", { name: "Request access", exact: true })).toHaveAttribute("href", "https://huggingface.co/black-forest-labs/FLUX.1-schnell");
  await library(page).getByRole("searchbox", { name: "Search Hugging Face" }).fill("https://huggingface.co/settings/tokens");
  await page.keyboard.press("Enter");
  await expect(library(page).getByRole("alert")).toContainText("Type a model as author/name");
  await expect(library(page).getByRole("link", { name: "Request access", exact: true })).toHaveCount(0);
});

for (const [width, height] of [[1258, 871], [1280, 720]]) {
  test(`local LoRAs: find, mix, save and apply, at ${width} × ${height}`, async ({ page, world: { studio, home, calls, civitai } }) => {
    await page.setViewportSize({ width, height });
    const drive = path.join(home, "Drive/LoRAs");
    const blue = fakeLora(path.join(drive, "nested/deeper/blue tiles.safetensors"), "blue");
    writeFileSync(blue.replace(/safetensors$/, "civitai.info"), JSON.stringify({ trainedWords: ["azulejo pattern", "<lora:x:1>"] }));
    writeFileSync(blue.replace(/safetensors$/, "preview.png"), await sharp({ create: { width: 90, height: 60, channels: 3, background: "#1f3f9e" } }).png().toBuffer());
    fakeLora(path.join(drive, "one/twin.safetensors"), "twin 1");
    fakeLora(path.join(drive, "two/twin.safetensors"), "twin 2");
    fakeLora(path.join(drive, "older.safetensors"), "older", LORA.sd1);
    await openWithModel(page, studio.url);
    await page.getByRole("button", { name: "Manage LoRAs…" }).click();
    const shown = library(page);
    const items = shown.getByRole("list", { name: "Local LoRAs" }).getByRole("listitem");
    await expect(tab(page, "Local LoRAs")).toHaveAttribute("aria-selected", "true");
    await expect(items).toHaveCount(6); // the default folder and the usual ones
    await expect(applyMix(page)).toBeDisabled();
    await expect(applyMix(page)).toHaveAccessibleDescription("Add a LoRA first.");
    await expect(applyMix(page)).toBeInViewport({ ratio: 1 });

    // Pictures, or a tile.
    await expect.poll(() => loraCard(page, "blue tiles").locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(90);
    await expect(loraCard(page, "older").locator("[data-tile]")).toBeVisible();
    await expect(shown.getByRole("button", { name: "Add LoRA older" })).toBeDisabled();
    await expect(loraCard(page, "older")).toContainText("It doesn’t work with blue xl.");
    await shot(page, `loras-grid-${height}`);

    // Search, family, folder and favorites.
    const search = shown.getByRole("searchbox", { name: "Search LoRAs" });
    await search.fill("AZULEJO pat");
    await expect(items).toHaveCount(1);
    await expect(shown.getByText("1 of 6 LoRAs")).toBeVisible();
    await expect(items).not.toContainText("lora:");
    await shown.getByRole("button", { name: "Favorite blue tiles" }).click();
    await search.fill("");
    await shown.getByLabel("Family").selectOption("sd1");
    await expect(items).toHaveCount(1);
    await shown.getByLabel("Family").selectOption("");
    await shown.getByRole("combobox", { name: "Folder", exact: true }).selectOption(drive);
    await expect(items).toHaveCount(4);
    await shown.getByRole("button", { name: /^Favorites \(/ }).click();
    await expect(items).toHaveCount(1);
    await expect(shown.getByRole("button", { name: "Favorite blue tiles" })).toHaveAttribute("aria-pressed", "true");
    await shown.getByRole("button", { name: /^All LoRAs/ }).click();

    // A mix, by keyboard and mouse. Nothing reaches the image before it's applied.
    await shown.getByRole("button", { name: "Add LoRA blue tiles" }).focus();
    await page.keyboard.press("Enter");
    await expect(shown.getByRole("button", { name: "Remove LoRA blue tiles" })).toBeFocused();
    await clickAt(page, shown.getByRole("button", { name: "Add LoRA twin in two" }));
    await shown.getByLabel("Strength of blue tiles").press("ArrowRight");
    await expect(shown.getByLabel("Strength of blue tiles")).toHaveValue("0.85");
    await shown.getByLabel("Strength of twin").fill("1.4");
    await shown.getByLabel("Save this mix as").fill("Kitchen wall");
    await page.keyboard.press("Enter");
    await expect(shown.getByRole("button", { name: "Load Kitchen wall" })).toBeVisible();
    await clickAt(page, shown.getByRole("button", { name: "List", exact: true }));
    await expect(items.filter({ hasText: "nested/deeper/blue tiles.safetensors" })).toHaveCount(1);
    await shot(page, `loras-list-${height}`);
    await shown.getByRole("button", { name: "Close" }).click();
    await expect(page.getByLabel("Strength of blue tiles")).toHaveCount(0);

    // Favorites, the view and the mix are still there after a restart.
    await studio.stop();
    await studio.launch();
    await page.reload();
    await page.getByRole("button", { name: "Manage LoRAs…" }).click();
    await expect(shown.getByRole("button", { name: "List", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(shown.getByRole("button", { name: "Favorite blue tiles" })).toHaveAttribute("aria-pressed", "true");
    await shown.getByRole("button", { name: "Load Kitchen wall" }).click();
    await expect(shown.getByLabel("Strength of twin")).toHaveValue("1.4");
    await clickAt(page, applyMix(page));
    await expect(shown).toHaveCount(0);
    await expect(page.getByRole("slider", { name: "Strength of blue tiles" })).toHaveValue("0.85");
    await expect(history(page)).toHaveCount(0); // making the image is up to the user
    await page.getByRole("button", { name: "Insert trigger words: azulejo pattern" }).click();
    await shot(page, `loras-applied-${height}`);

    const request = page.waitForRequest((each) => each.method() === "POST" && each.url().endsWith("/api/jobs"));
    await generate(page).click();
    const { settings } = (await request).postDataJSON() as { settings: { loras: { sha256: string; strength: number }[] } };
    expect(settings.loras).toMatchObject([{ name: "blue tiles", strength: 0.85 }, { name: "twin in two", strength: 1.4 }]);
    expect(JSON.stringify(settings)).not.toContain(home);
    await expect(history(page)).toHaveAttribute("data-status", "completed");
    expect(calls()[0]).toMatch(/\|azulejo pattern<lora:a01:0\.85><lora:a02:1\.4>\|/);
    expect(existsSync(blue)).toBe(true);
    expect(civitai.downloads).toBe(0);
  });
}

test("local LoRAs: a missing drive, a changed file and another model are explained", async ({ page, world: { studio, home } }) => {
  const drive = path.join(home, "Drive/LoRAs");
  fakeLora(path.join(drive, "blue.safetensors"), "blue");
  fakeLora(path.join(drive, "red.safetensors"), "red");
  fakeCheckpoint(path.join(home, "Fooocus/models/small.safetensors"), TENSORS.sd1);
  await openWithModel(page, studio.url);
  await page.getByRole("button", { name: "Manage LoRAs…" }).click();
  const shown = library(page);
  for (const name of ["blue", "red"]) await shown.getByRole("button", { name: `Add LoRA ${name}` }).click();
  await shown.getByRole("button", { name: "Favorite red" }).click();
  await shown.getByLabel("Save this mix as").fill("Both");
  await shown.getByRole("button", { name: "Save", exact: true }).click();
  await expect(shown.getByRole("button", { name: "Load Both" })).toBeVisible();

  // The file changes after it was listed. The server notices before anything is applied.
  let held = true;
  await page.route(/\/api\/local$/, (route) => (held ? route.abort() : route.continue()));
  fakeLora(path.join(drive, "red.safetensors"), "not red anymore");
  await applyMix(page).click();
  await expect(shown.getByRole("alert")).toContainText(/Missing on this computer: red/);
  held = false;
  await expect(applyMix(page)).toHaveAccessibleDescription(/Remove or turn off/);

  // The drive goes away, and comes back.
  renameSync(path.join(home, "Drive"), path.join(home, "Unplugged"));
  await shown.getByRole("button", { name: "Refresh" }).click();
  await expect(shown.getByText(/Drive\/LoRAs isn’t available/)).toBeVisible();
  await expect(shown.getByRole("button", { name: "Add LoRA blue" })).toHaveCount(0);
  await shown.getByRole("button", { name: /^Favorites \(/ }).click();
  await expect(shown.getByText("1 favorite isn’t on this computer right now.")).toBeVisible();
  await shown.getByRole("button", { name: /^All LoRAs/ }).click();
  await shot(page, "loras-offline");
  renameSync(path.join(home, "Unplugged"), path.join(home, "Drive"));
  await shown.getByRole("button", { name: "Refresh" }).click();
  await expect(shown.getByText(/isn’t available/)).toHaveCount(0);
  await shown.getByRole("button", { name: "Load Both" }).click();
  await expect(shown.getByText(/Its file was replaced/)).toHaveCount(1);
  await shown.getByRole("button", { name: "Remove 1 LoRA that can’t be used" }).click();
  await applyMix(page).click();
  await expect(shown).toHaveCount(0);
  await expect(page.getByRole("slider", { name: "Strength of blue" })).toHaveValue("0.8");
  await expect(page.getByLabel("Strength of red")).toHaveCount(0);

  // Another kind of model.
  await page.getByRole("button", { name: "Model Library" }).click();
  await shown.getByRole("button", { name: "Add and use small" }).click();
  await page.getByRole("button", { name: "Manage LoRAs…" }).click();
  await expect(shown.getByText("It is made for Stable Diffusion XL, not Stable Diffusion 1.x.")).toBeVisible();
  await expect(applyMix(page)).toBeDisabled();
  await expect(generate(page)).toBeDisabled();
});

for (const [width, height] of [[1258, 871], [900, 620]]) {
  test.describe(`local LoRA tools at ${width} × ${height}`, () => {
    test.use({ viewport: { width, height }, permissions: ["clipboard-read", "clipboard-write"] });

    test("sort, rename, copy and shortcuts", async ({ page, world: { studio, home, calls, civitai } }) => {
      const drive = path.join(home, "Drive/LoRAs");
      const add = (name: string, seed: string, day: number, tensors: Record<string, number[]> = LORA.sdxl) => utimesSync(fakeLora(path.join(drive, name), seed, tensors), day * 86400, day * 86400);
      writeFileSync(path.join(path.dirname(fakeLora(path.join(drive, "azul.safetensors"), "azul, with a longer name")), "azul.json"), JSON.stringify({ trainedWords: ["azul tile"] }));
      utimesSync(path.join(drive, "azul.safetensors"), 86400, 86400);
      add("b/twin.safetensors", "twin b", 30_000);
      add("a/twin.safetensors", "twin a", 30_000);
      add("zinc.safetensors", "zinc", 40_000, { ...LORA.sdxl, "lora_te1_big.lora_down.weight": [64, 64], "lora_te1_big.lora_up.weight": [64, 64] });
      await openWithModel(page, studio.url);
      await page.getByRole("button", { name: "Manage LoRAs…" }).click();
      const shown = library(page);
      const items = shown.getByRole("list", { name: "Local LoRAs" }).getByRole("listitem");
      const order = () => items.evaluateAll((all) => all.map((item) => item.querySelector("button[title$='the mix']")!.getAttribute("aria-label")!.replace(/^(Add|Remove) LoRA /, "")));
      const drop = shown.getByRole("combobox", { name: "Folder", exact: true });
      await drop.selectOption(drive);
      await expect.poll(order).toEqual(["azul", "twin in a", "twin in b", "zinc"]);
      for (const name of ["twin in b", "azul"]) await shown.getByRole("button", { name: `Add LoRA ${name}` }).click();
      const sort = shown.getByLabel("Sort by");
      for (const [by, expected] of [["Name Z–A", ["zinc", "twin in a", "twin in b", "azul"]], ["Largest", ["zinc", "azul", "twin in a", "twin in b"]], ["Newest", ["zinc", "twin in a", "twin in b", "azul"]]] as const) {
        await sort.selectOption(by);
        await expect.poll(order).toEqual(expected);
      }
      await shown.getByRole("button", { name: "List", exact: true }).click();
      expect(await order()).toEqual(["zinc", "twin in a", "twin in b", "azul"]);
      const mixed = shown.getByRole("complementary", { name: "Mix" }).getByRole("slider");
      expect(await mixed.evaluateAll((all) => all.map((each) => each.getAttribute("aria-label")))).toEqual(["Strength of twin in b", "Strength of azul"]);

      // Shortcuts, from wherever the keyboard is.
      const search = shown.getByRole("searchbox", { name: "Search LoRAs" });
      await expect(shown.getByText("Shortcuts: Ctrl+K search, F5 refresh, Ctrl+S save the mix.")).toBeVisible();
      await page.keyboard.press("Control+k");
      await expect(search).toBeFocused();
      await page.keyboard.type("twin");
      await expect(items).toHaveCount(2);
      let loads = 0;
      page.on("domcontentloaded", () => loads++);
      const scan = page.waitForRequest((request) => request.url().endsWith("/api/local/scan"));
      await page.keyboard.press("F5");
      await scan;
      await expect(search).toHaveValue("twin");
      await shown.getByLabel("Strength of azul").fill("0.35");
      await page.keyboard.press("Control+s");
      const name = shown.getByLabel("Save this mix as");
      await expect(name).toBeFocused();
      await expect(shown.getByText("Type a name, then save.")).toBeVisible();
      await page.keyboard.type("Wall");
      await page.keyboard.press("Control+s");
      await expect(shown.getByText("Saved as Wall.")).toBeVisible();
      await name.fill("Floor");
      await page.keyboard.press("Enter");
      await expect(shown.getByRole("button", { name: "Load Floor" })).toBeVisible();
      await shown.getByRole("tab", { name: "Installed" }).click();
      await page.keyboard.press("Control+k");
      await expect(shown.getByRole("tab", { name: "Installed" })).toBeFocused();
      await shown.getByRole("tab", { name: "Local LoRAs" }).click();
      expect(loads).toBe(0);

      // Renaming.
      const prefs = path.join(studio.dataDir, "models/lora-prefs.json");
      const saved = () => (JSON.parse(readFileSync(prefs, "utf8")) as { mixes: { id: string; name: string; loras: unknown[] }[] }).mixes;
      const before = saved().find((mix) => mix.name === "Wall")!;
      const rename = shown.getByRole("button", { name: "Rename Wall" });
      await rename.focus();
      await page.keyboard.press("Enter");
      const field = shown.getByLabel("New name");
      await expect(field).toBeFocused();
      await expect(field).toHaveValue("Wall");
      for (const [wrong, why] of [["  ", "Type a name."], ["floor", "Another mix has that name."]]) {
        await field.fill(wrong);
        await page.keyboard.press("Enter");
        await expect(shown.getByRole("alert").filter({ hasText: why })).toBeVisible();
      }
      await shot(page, `rename-${height}`);
      await page.keyboard.press("Escape");
      await expect(rename).toBeFocused();
      await expect(shown).toBeVisible();
      await clickAt(page, rename);
      await field.fill("Kitchen");
      mkdirSync(`${prefs}.tmp`); // the disk refuses
      await page.keyboard.press("Enter");
      await expect(shown.getByText("That couldn’t be saved. The mix is still called “Wall”.")).toBeVisible();
      expect(saved().find(({ id }) => id === before.id)).toEqual(before);
      rmSync(`${prefs}.tmp`, { recursive: true });
      await page.keyboard.press("Control+s");
      await expect(shown.getByRole("button", { name: "Rename Kitchen" })).toBeFocused();
      expect(saved().find(({ id }) => id === before.id)).toEqual({ ...before, name: "Kitchen" });
      await shown.getByRole("button", { name: "Rename Floor" }).click();
      await clickAt(page, shown.getByRole("button", { name: "Cancel" }));
      await expect(shown.getByRole("button", { name: "Load Floor" })).toBeVisible();

      // Copying.
      const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
      await page.evaluate(() => navigator.clipboard.writeText("untouched"));
      const open = shown.getByRole("button", { name: "Copy mix" });
      await clickAt(page, open);
      const as = shown.getByRole("list", { name: "Copy as" });
      expect(await clipboard()).toBe("untouched");
      await expect(as.getByRole("button", { name: "LoRA tags" })).toBeDisabled();
      await expect(as.getByRole("button", { name: "LoRA tags" })).toHaveAccessibleDescription(/Several different files are named “twin”/);
      await shot(page, `copy-${height}`);
      for (const [format, text] of [["Names and strengths", "twin in b: 0.8\nazul: 0.35"], ["File paths", `${drive}/b/twin.safetensors\n${drive}/azul.safetensors`], ["Trigger words", "azul tile"]]) {
        await as.getByRole("button", { name: format }).press("Enter");
        await expect(shown.getByText(`${format} copied.`)).toBeVisible();
        expect(await clipboard()).toBe(text);
      }
      await shown.getByRole("checkbox", { name: "Enable twin in b" }).uncheck();
      await clickAt(page, as.getByRole("button", { name: "LoRA tags" }));
      await expect.poll(clipboard).toBe("<lora:azul:0.35>");
      await shown.getByRole("checkbox", { name: "Enable twin in b" }).check();

      // Everything is there after a restart, and the right LoRAs reach the request.
      await studio.stop();
      await studio.launch();
      await page.reload();
      await expect(prompt(page)).toHaveValue("");
      await page.getByRole("button", { name: "Manage LoRAs…" }).click();
      await expect(sort).toHaveValue("newest");
      await shown.getByRole("button", { name: "Load Kitchen" }).click();
      await expect(applyMix(page)).toBeInViewport({ ratio: 1 });
      await applyMix(page).press("Enter");
      await expect(shown).toHaveCount(0);
      await expect(history(page)).toHaveCount(0);
      await prompt(page).fill("a wall");
      const request = page.waitForRequest((each) => each.method() === "POST" && each.url().endsWith("/api/jobs"));
      await generate(page).click();
      expect(((await request).postDataJSON() as { settings: { loras: unknown[] } }).settings.loras).toMatchObject([{ name: "twin in b", strength: 0.8 }, { name: "azul", strength: 0.35 }]);
      await expect(history(page)).toHaveAttribute("data-status", "completed");
      expect(calls()[0]).toMatch(/\|a wall<lora:a01:0\.8><lora:a02:0\.35>\|/);
      expect(civitai.downloads).toBe(0);
    });

    test("changes in the folder show up by themselves, and nothing else moves", async ({ page, world: { studio, home } }) => {
      const drive = path.join(home, "Drive/LoRAs");
      for (let n = 10; n < 30; n++) fakeLora(path.join(drive, `tile ${n}.safetensors`), n);
      await openWithModel(page, studio.url);
      await page.getByRole("button", { name: "Manage LoRAs…" }).click();
      const shown = library(page);
      const items = shown.getByRole("list", { name: "Local LoRAs" }).getByRole("listitem");
      const search = shown.getByRole("searchbox", { name: "Search LoRAs" });
      await search.fill("tile");
      await expect(items).toHaveCount(20);
      await shown.getByRole("button", { name: "List", exact: true }).click();
      for (const n of [12, 20, 21]) await shown.getByRole("button", { name: `Add LoRA tile ${n}` }).click();
      const heart = shown.getByRole("button", { name: "Favorite tile 20" });
      await heart.focus();
      await expect(heart).toBeInViewport({ ratio: 1 });
      await page.waitForTimeout(3500); // so the first look at the folders is over
      const top = async () => Math.round((await heart.boundingBox())!.y);
      const before = await top();
      let scans = 0;
      page.on("request", (request) => void (request.url().endsWith("/scan") && scans++));

      // A download in progress, then finished. Others change at the same time.
      const whole = readFileSync(fakeLora(path.join(home, "source.safetensors"), "new"));
      mkdirSync(path.join(drive, "new"));
      writeFileSync(path.join(drive, "new/tile 99.safetensors.part"), whole);
      writeFileSync(path.join(drive, "new/tile 98.safetensors"), whole.subarray(0, whole.length - 9));
      renameSync(path.join(drive, "tile 25.safetensors"), path.join(drive, "new/tile 97.safetensors"));
      await expect(items.filter({ hasText: "tile 97" })).toHaveCount(1);
      await expect(items).toHaveCount(20);
      renameSync(path.join(drive, "new/tile 99.safetensors.part"), path.join(drive, "new/tile 99.safetensors"));
      await expect(items.filter({ hasText: "tile 99" })).toHaveCount(1);
      await expect(heart).toBeFocused();
      expect(await top()).toBe(before);
      await expect(search).toHaveValue("tile");

      // One of the mix is replaced, another is removed.
      fakeLora(path.join(drive, "tile 21.safetensors"), "something else");
      rmSync(path.join(drive, "tile 12.safetensors"));
      const mix = shown.getByRole("complementary", { name: "Mix" });
      await expect(mix.getByRole("listitem", { name: "tile 21" })).toContainText("Its file was replaced");
      await expect(mix.getByRole("listitem", { name: "tile 12" })).toContainText("Its file is missing");
      await expect(mix.getByRole("listitem", { name: "tile 20" }).getByText(/Its file/)).toHaveCount(0);
      await expect(applyMix(page)).toBeDisabled();
      await expect(applyMix(page)).toHaveAccessibleDescription(/can’t be used/);
      await shot(page, `changed-${height}`);

      // The one with the keyboard's focus disappears.
      rmSync(path.join(drive, "tile 20.safetensors"));
      await expect(heart).toHaveCount(0);
      await expect(shown.getByRole("list", { name: "Local LoRAs" })).toBeFocused();

      // The drive goes, and comes back.
      renameSync(path.join(home, "Drive"), path.join(home, "Unplugged"));
      await expect(shown.getByText(/Drive\/LoRAs isn’t available/)).toBeVisible();
      await expect(items).toHaveCount(0);
      renameSync(path.join(home, "Unplugged"), path.join(home, "Drive"));
      copyFileSync(path.join(home, "source.safetensors"), path.join(drive, "tile 96.safetensors"));
      await expect(shown.getByText(/isn’t available/)).toHaveCount(0);
      await expect(shown.getByRole("button", { name: "Add LoRA tile 15" })).toBeVisible();
      expect(scans).toBe(0); // nobody pressed Refresh
    });
  });
}

const hubTab = async (page: Page) => {
  await page.getByRole("button", { name: "Model Library" }).click();
  await tab(page, "Hugging Face").click();
  await expect(library(page).getByRole("button", { name: "Refresh catalog" })).toBeEnabled(); // it looks by itself the first time
};
const models = (page: Page) => library(page).getByRole("list", { name: "Models", exact: true });
const modelRow = (page: Page, name: string) => models(page).getByRole("listitem").filter({ has: page.getByRole("checkbox", { name: `Select ${name}`, exact: true }) });
const count = (page: Page, name: string) => library(page).getByLabel("Model counts").locator("div").filter({ hasText: name }).locator("dd");
const downloadAll = (page: Page) => library(page).getByRole("button", { name: "Download all compatible models" });
/** Small stand-ins for published models. */
function publishModels({ hub }: World, extra: Record<string, { file: string; tags?: string[]; tensors?: Record<string, number[]> }> = {}) {
  const [, turbo, sd15, dream] = RECOMMENDED;
  const source = mkdtempSync(path.join(tmpdir(), "azulejo models "));
  const make = (id: string, file: string, tensors: Record<string, number[]>, tags: string[] = []) => hub.repos.push({ id, sha: "e".repeat(40), tags, files: { [file]: readFileSync(fakeCheckpoint(path.join(source, file), { ...tensors, [id]: [20_000] })) } });
  hub.repos = hub.repos.filter(({ id }) => id !== "maker/vases" && id !== PORCELAIN && id !== SDXL.repository);
  for (const each of [turbo, sd15, dream]) make(each.repo, each.file, each === turbo ? TENSORS.sdxl : TENSORS.sd1);
  for (const [id, { file, tags, tensors = TENSORS.sdxl }] of Object.entries(extra)) make(id, file, tensors, tags);
  rmSync(source, { recursive: true, force: true });
  return { turbo, sd15, dream, content: (repo: string, file: string) => hub.repos.find(({ id }) => id === repo)!.files[file] as Buffer };
}

for (const [width, height] of [[1258, 871], [390, 800]]) {
  test(`models on Hugging Face: one approval, adding more, pause, restart and use, at ${width} × ${height}`, async ({ page, world }) => {
    const { studio, hub, home } = world;
    await page.setViewportSize({ width, height });
    const { turbo, sd15, dream, content } = publishModels(world, { "SG161222/RealVisXL_V5.0": { file: "RealVisXL_V5.0_fp16.safetensors", tags: ["photorealistic"] } });
    // One is on this computer already, under another name.
    writeFileSync(path.join(home, "Fooocus/models/my dream.safetensors"), content(dream.repo, dream.file));
    await openWithModel(page, studio.url);
    await hubTab(page);
    const shown = library(page);
    const row = (name: string) => modelRow(page, name);
    const button = (name: string | RegExp) => shown.getByRole("button", { name });
    await expect(row(dream.name)).toContainText("On this computer");
    await expect(row(turbo.name)).toContainText("Its license is for non-commercial use.");
    await expect(row(sd15.name)).toContainText(/Can run\. Stable Diffusion 1\.x, .*license openrail/);
    await expect(row("RealVisXL V5.0")).toContainText("Photorealistic");
    for (const [name, number] of [["Installed", 1], ["Downloading", 0], ["Available", 4], ["Need access", 1], ["Incompatible", 0]] as const) await expect(count(page, name)).toHaveText(String(number));
    await shot(page, `catalog-${width}`);
    expect(await shown.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);

    // Two are started, and stay in progress.
    for (const each of [turbo, sd15]) hub.behave(each.file, { hold: 1000 });
    await button("Select all compatible").click();
    await expect(button("Download selected models (4)")).toBeVisible();
    await button("Deselect all").click();
    for (const each of [turbo, sd15]) await shown.getByRole("checkbox", { name: `Select ${each.name}` }).check();
    await button("Download selected models (2)").click();
    const dialog = page.getByRole("dialog", { name: /^(Download|Add) \d+ models?\?$/ });
    await expect(dialog).toHaveAccessibleName("Download 2 models?");
    await expect(dialog).toContainText(path.join(home, "Drive/Models"));
    expect(hub.storage.requests.every(({ range }) => range)).toBe(true); // nothing before the approval
    await dialog.getByRole("button", { name: "Confirm download" }).dblclick();
    await expect(dialog).toHaveCount(0);
    const bar = (name: string) => shown.getByRole("progressbar", { name, exact: true }).evaluate((node: HTMLProgressElement) => [node.value, node.max]);
    const sizes = [turbo, sd15].map(({ repo, file }) => content(repo, file).length);
    for (const [at, { name }] of [turbo, sd15].entries()) await expect.poll(() => bar(`${name} progress`)).toEqual([1000, sizes[at]]);
    await expect.poll(() => bar("Overall progress")).toEqual([2000, sizes[0] + sizes[1]]);
    await expect(shown.getByText(/^2 downloads, .* of .* \(\d+%\)/)).toBeVisible();
    await expect(count(page, "Downloading")).toHaveText("2");
    await expect(count(page, "Available")).toHaveText("2");

    // The rest is added while those run. What is queued isn't offered again.
    await downloadAll(page).click();
    await expect(dialog).toHaveAccessibleName("Download 1 model?");
    await expect(dialog).toContainText("1 model already on this computer will be used from where it is.");
    await expect(dialog.getByRole("list", { name: "Models in this batch" }).getByRole("checkbox")).toHaveCount(2);
    await shot(page, `catalog-confirm-${width}`);
    await dialog.getByRole("button", { name: "Confirm download" }).click();
    await expect(row("RealVisXL V5.0")).toContainText("Waiting"); // two at a time
    await expect(row(dream.name)).toContainText("Installed");
    await shot(page, `catalog-progress-${width}`);
    await shown.getByLabel("Downloads at the same time").selectOption("3");
    await expect(row("RealVisXL V5.0")).toContainText("Installed");
    await expect(count(page, "Installed")).toHaveText("3");

    // Nothing new is left, and the button still answers.
    await expect(downloadAll(page)).toBeEnabled();
    await downloadAll(page).click();
    const panel = page.getByRole("dialog", { name: "No new models to download" });
    await expect(panel).toContainText("installed or in the queue");
    await expect(panel.getByRole("button", { name: "Discover more models" })).toBeEnabled();
    await shot(page, `catalog-status-${width}`);
    await panel.getByRole("button", { name: "Close" }).click();

    await button("Pause Stable Diffusion 1.5").click();
    await expect(row(sd15.name)).toContainText("Paused");
    await expect(row(turbo.name)).toContainText("Downloading"); // only that one
    await button("Resume Stable Diffusion 1.5").click();
    await expect(row(sd15.name)).toContainText("Downloading");
    await button("Pause all").click();
    await expect(row(turbo.name)).toContainText("Paused");
    await button("Resume all").click();
    await expect(row(turbo.name)).toContainText("Downloading");

    await studio.stop();
    for (const each of [turbo, sd15]) hub.behave(each.file, {});
    await studio.launch(); // goes on by itself
    await page.reload();
    await hubTab(page);
    await expect(row(turbo.name)).toContainText("Installed");
    await expect(row(sd15.name)).toContainText("Installed");
    expect(readFileSync(path.join(home, "Drive/Models/stabilityai--sdxl-turbo", turbo.file)).equals(content(turbo.repo, turbo.file))).toBe(true);
    await button("Use model Stable Diffusion 1.5").click();
    await expect(shown).toHaveCount(0);
    await expect(page.getByText("512 × 512 pixels")).toBeVisible();
  });
}

test("models on Hugging Face: discovering more, filters and search results", async ({ page, world }) => {
  const { studio } = world;
  const names = ["amber", "basalt", "coral", "dune", "ember", "fjord"];
  publishModels(world, {
    ...Object.fromEntries(names.map((name) => [`maker/${name}-mix`, { file: `${name}.safetensors`, tensors: TENSORS.sd1, tags: name === "fjord" ? ["landscape"] : ["anime"] }])),
    "maker/stable-diffusion-2-1": { file: "v2-1_768.safetensors", tensors: { ...TENSORS.sd1, "model.diffusion_model.input_blocks.1.1.transformer_blocks.0.attn2.to_k.weight": [320, 1024] } },
  });
  await openWithModel(page, studio.url);
  await hubTab(page);
  const shown = library(page);
  const rows = models(page).getByRole("listitem");
  const pick = (label: string, option: string) => shown.getByRole("group", { name: "Filters" }).getByLabel(label).selectOption({ label: option });
  await expect(count(page, "Incompatible")).toHaveText("1");
  await expect(modelRow(page, "Fjord mix")).toHaveCount(0);
  for (let round = 0; round < 4 && !(await modelRow(page, "Fjord mix").count()); round++) {
    await shown.getByRole("button", { name: "Discover more models" }).click();
    await expect(shown.getByText(/^(Found \d+ more|Nothing new)/)).toBeVisible();
  }
  await expect(count(page, "Available")).toHaveText("9");
  await pick("Style", "Landscapes");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Fjord mix");
  await downloadAll(page).click(); // only what the filters show
  await expect(page.getByRole("dialog", { name: "Download 1 model?" })).toContainText("Fjord mix");
  await page.keyboard.press("Escape");
  await pick("Style", "Architecture");
  await expect(rows).toHaveCount(0);
  await downloadAll(page).click();
  const panel = page.getByRole("dialog", { name: "No new models to download" });
  await expect(panel).toContainText("Your filters leave out 9 models");
  await panel.getByRole("button", { name: "Clear filters" }).click();
  await expect(rows).toHaveCount(9);
  await pick("Model family", "DreamShaper");
  await expect(rows).toHaveCount(1);
  await pick("Model family", "Stable Diffusion 2.1");
  await pick("Show", "Can’t run here");
  await expect(rows).toContainText("Stable Diffusion 2.x isn't supported");
  await expect(rows.getByRole("checkbox")).toBeDisabled();
  await shown.getByRole("button", { name: "Clear filters" }).click();
  await pick("Show", "Needs access");
  await expect(rows.getByRole("link", { name: "Request access to FLUX.1 schnell" })).toHaveAttribute("href", "https://huggingface.co/black-forest-labs/FLUX.1-schnell");
  await pick("Show", "Already installed");
  await expect(rows).toHaveCount(0);
  await pick("Show", "All compatible");
  await pick("Order", "Name");
  await expect(rows.first()).toContainText("Amber mix");

  // Results of the search above can be checked and added.
  await shown.getByRole("searchbox", { name: "Search Hugging Face" }).fill("mix");
  await shown.getByRole("button", { name: "Search", exact: true }).click();
  await shown.getByRole("button", { name: "Check these for this computer" }).click();
  await expect(rows).toHaveCount(9);
});

test("models on Hugging Face: not enough space", async ({ page, world }) => {
  const { studio, hub } = world;
  const { sd15 } = publishModels(world);
  // Only the start of it exists. It is larger than what is free.
  hub.repos.push({ id: "maker/enormous-xl", sha: "e".repeat(40), files: { "enormous.safetensors": { ...checkpointHead({ ...TENSORS.sdxl, enormous: [9_000_000_000] }), sha256: "f".repeat(64) } } });
  await page.route(/\/api\/local$/, async (route) => {
    const response = await route.fetch();
    const state = await response.json();
    await route.fulfill({ response, json: { ...state, modelFolder: { ...state.modelFolder, free: 1e9 } } });
  });
  await openWithModel(page, studio.url);
  await hubTab(page);
  const shown = library(page);
  await shown.getByRole("searchbox", { name: "Search Hugging Face" }).fill("enormous");
  await shown.getByRole("button", { name: "Search", exact: true }).click();
  await shown.getByRole("button", { name: "Check these for this computer" }).click();
  await expect(modelRow(page, "Enormous XL")).toBeVisible();
  await downloadAll(page).click();
  const dialog = page.getByRole("dialog", { name: /^Download \d+ models\?$/ });
  await expect(dialog.getByRole("alert")).toContainText("There isn’t enough space");
  await expect(dialog.getByRole("button", { name: "Confirm download" })).toBeDisabled();
  await shot(page, "catalog-space");
  await dialog.getByRole("button", { name: "Keep only what fits" }).click();
  await expect(dialog.getByRole("checkbox", { name: /Enormous/ })).not.toBeChecked();
  await expect(dialog.getByRole("checkbox", { name: new RegExp(sd15.name) })).toBeChecked();
  await expect(dialog.getByRole("button", { name: "Confirm download" })).toBeEnabled();
});

test("models on Hugging Face: connecting an account", async ({ page, world }) => {
  const { studio } = world;
  publishModels(world);
  const saved: unknown[] = [];
  let connected = false;
  await page.route(/\/api\/local$/, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), hubToken: connected } });
  });
  await page.route("**/desktop/hugging-face-key", (route) => {
    if (route.request().method() === "DELETE") connected = false;
    else {
      saved.push(route.request().postDataJSON());
      if (saved.length === 1) return route.fulfill({ status: 422, json: { error: "Hugging Face didn't accept this token." } });
      connected = true;
    }
    return route.fulfill({ json: { keyring: true } });
  });
  await page.route("**/api/hub/account", (route) => route.fulfill({ json: { name: "tester" } }));
  await openWithModel(page, studio.url);
  await hubTab(page);
  const account = library(page).getByRole("region", { name: "Hugging Face account" });
  await expect(account.getByRole("link", { name: "Create access token" })).toHaveAttribute("href", "https://huggingface.co/settings/tokens");
  await account.getByRole("button", { name: "Connect to Hugging Face" }).click();
  const dialog = page.getByRole("dialog", { name: "Connect to Hugging Face" });
  const input = dialog.getByLabel("Access token", { exact: true });
  await expect(input).toHaveAttribute("type", "password");
  await input.fill("hf_wrong");
  await dialog.getByRole("button", { name: "Save and validate" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Hugging Face didn't accept this token.");
  await shot(page, "account-connect");
  await input.fill("hf_right");
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(account).toContainText("Hugging Face is connected.");
  await expect(account).toContainText("Token accepted. It is encrypted");
  expect(saved).toEqual([{ key: "hf_wrong" }, { key: "hf_right" }]);
  expect(await page.content()).not.toContain("hf_right");
  await account.getByRole("button", { name: "Validate connection" }).click();
  await expect(account).toContainText("Connected as tester.");
  await account.getByRole("button", { name: "Disconnect account" }).click();
  await page.getByRole("dialog", { name: "Disconnect Hugging Face?" }).getByRole("button", { name: "Disconnect", exact: true }).click();
  await expect(account).toContainText("Hugging Face isn’t connected.");
});

test("models on Hugging Face: canceling, the folder and being offline", async ({ page, world }) => {
  const { studio, hub, home } = world;
  const { turbo } = publishModels(world);
  await page.route("**/desktop/open-models", (route) => route.fulfill({ status: 409, json: { error: "That folder is created with the first download." } }));
  await openWithModel(page, studio.url);
  await hubTab(page);
  const shown = library(page);
  await shown.getByRole("button", { name: "Open models folder" }).click();
  await expect(shown.getByRole("alert")).toContainText("created with the first download");
  await shown.getByRole("checkbox", { name: "Select SDXL Turbo" }).check();
  hub.behave(turbo.file, { hold: 1000 });
  await shown.getByRole("button", { name: "Download selected models (1)" }).click();
  await page.getByRole("button", { name: "Confirm download" }).click();
  const part = () => readdirSync(path.join(home, "Drive/Models/stabilityai--sdxl-turbo"));
  await expect.poll(() => { try { return part().length; } catch { return 0; } }).toBe(1);
  await shown.getByRole("button", { name: "Cancel pending downloads" }).click();
  await page.getByRole("dialog", { name: "Cancel 1 download?" }).getByRole("button", { name: "Cancel pending downloads" }).click();
  await expect(shown.getByRole("checkbox", { name: "Select SDXL Turbo" })).toBeEnabled();
  expect(part()).toEqual([]);

  // What was found stays when Hugging Face can't be reached.
  hub.stop();
  await studio.stop();
  await studio.launch();
  await page.reload();
  await hubTab(page);
  await expect(modelRow(page, "SDXL Turbo")).toBeVisible();
  await shown.getByRole("button", { name: "Refresh catalog" }).click();
  await expect(shown.getByText(/can't be reached/)).toHaveCount(1);
  await expect(modelRow(page, "SDXL Turbo")).toBeVisible();
  await expect(downloadAll(page)).toBeEnabled();
});
