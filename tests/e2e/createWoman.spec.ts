import type { Locator, Page } from "@playwright/test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { WomenState } from "../../src/lib/women";
import { fakeCheckpoint, TENSORS } from "../support/fakeCheckpoint";
import { fakeEngine } from "../support/fakeEngine";
import { fakeLora } from "../support/fakeLora";
import { expect, expectLoaded, StudioServer, test } from "./studio";

// "Create a Woman": from four choices to a saved character with pictures, with a stand-in for the engine.

let root: string;
let studio: StudioServer;
const at = (...parts: string[]) => path.join(root, ...parts);
const calls = () => { try { return readFileSync(at("engine/calls"), "utf8").trim().split("\n"); } catch { return []; } };
const post = (url: string, body: object, method = "POST") => fetch(`${studio.url}${url}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((response) => response.json());
const women = async () => (await (await fetch(`${studio.url}/api/women`)).json()) as WomenState;

test.setTimeout(45_000);
test.use({ actionTimeout: 6000 });
test.beforeEach(async () => {
  root = mkdtempSync(path.join(tmpdir(), "azulejo create "));
  for (const folder of ["loras", "training"]) mkdirSync(at(folder));
  fakeCheckpoint(at("models/RealVisXL_V5.0_fp16.safetensors"), TENSORS.sdxl);
  fakeLora(at("loras/vera_lora.safetensors"), "vera");
  studio = await StudioServer.start({ HOME: root, AZULEJO_ENGINE_DIR: fakeEngine(at("engine")), AZULEJO_LORA_FOLDER: at("loras"), AZULEJO_MODEL_FOLDER: at("models"), AZULEJO_TRAINING_FOLDER: at("training"), CIVITAI_API_KEY: "", HF_TOKEN: "" });
  await post("/api/local/scan", {});
  await expect.poll(async () => ((await (await fetch(`${studio.url}/api/local`)).json()) as { loras: unknown[] }).loras.length).toBe(1);
  const { found } = (await (await fetch(`${studio.url}/api/local`)).json()) as { found: { id: number }[] };
  await post("/api/local/scan", { id: found[0].id }, "PUT");
  await expect.poll(async () => (await women()).candidates.length).toBe(1);
  await post("/api/women", { action: "add", sha256: (await women()).candidates[0].sha256, name: "Vera", words: "veraword", confirmed: true });
});
test.afterEach(async () => {
  await studio.dispose();
  rmSync(root, { recursive: true, force: true });
});

const tab = (page: Page, name: string) => page.getByRole("tab", { name, exact: true });
const summary = (page: Page) => page.getByRole("group", { name: "Summary" });
const text = (page: Page) => page.getByRole("textbox", { name: "Photography prompt" });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).filter({ visible: true });
const pictures = (page: Page, name: string) => page.getByRole("list", { name: `Photographs of ${name}` }).getByRole("listitem");
const create = async (page: Page) => {
  await page.goto(`${studio.url}/women-studio`);
  await tab(page, "Create a Woman").click();
  await expect(page.getByRole("heading", { name: "Who she is" })).toBeVisible();
};
/** What a field shows, whether it is a list or a row of cards or colors. */
const valueOf = async (where: Locator, field: string) => {
  const list = where.getByRole("combobox", { name: field, exact: true });
  if ((await list.count()) > 0) return list.evaluate((each: HTMLSelectElement) => each.selectedOptions[0].text);
  return ((await where.getByRole("group", { name: field, exact: true }).locator("button[aria-pressed=true]").getAttribute("aria-label")) ?? "").replace(`${field}: `, "");
};
const pick = (where: Locator, field: string, option: string) => where.getByRole("group", { name: field, exact: true }).getByRole("button", { name: `${field}: ${option}`, exact: true }).click();
const shot = async (page: Page, name: string) => void (process.env.AZULEJO_SHOTS && (await page.screenshot({ path: path.join(process.env.AZULEJO_SHOTS, `${name}.png`) })));

test("nationality, origin, age and height are enough for a character with a picture, who stays", async ({ page }) => {
  await create(page);
  await page.getByRole("combobox", { name: "Nationality" }).fill("norw");
  await page.getByRole("option", { name: /Norwegian/ }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("group", { name: "Cities in Norway" }).getByRole("button", { name: "Oslo" }).click();
  await page.getByRole("slider", { name: "Age slider" }).fill("44");
  await page.getByRole("spinbutton", { name: "Height" }).fill("178");
  await page.getByRole("spinbutton", { name: "Height" }).press("Enter");
  await expect(summary(page)).toContainText("44 years · 178 cm · Oslo, Norway");
  await expect(summary(page)).toContainText("Skin color:"); // chosen by itself
  await expect(text(page)).toHaveValue(/^A photorealistic professional portrait of \(an? [a-z -]+-skinned woman:1\.(?:25|3|35|45)\), \([a-z ]+ skin:1\.\d+\), \(a 44-year-old Norwegian woman from Oslo, Norway:0\.2\), tall, about 178 cm tall, /);
  expect(calls()).toEqual([]); // nothing is made before it is asked for
  await button(page, "Generate Preview").click();
  await expect(pictures(page, "Your character")).toHaveCount(1);
  await expectLoaded(page.getByRole("button", { name: "Open full screen" }).getByRole("img"));
  expect(calls()[0]).toContain("|--steps|20|--cfg-scale|6.5|--sampling-method|euler_a|");
  expect(calls()[0]).toContain("RealVisXL_V5.0_fp16");
  expect(calls()[0]).not.toContain("<lora:");
  await button(page, "Generate Another Version").click();
  await expect(pictures(page, "Your character")).toHaveCount(2);
  await button(page, "Generate Image").click();
  await expect(pictures(page, "Your character")).toHaveCount(3);
  await expect.poll(() => calls().at(-1)).toContain("|--steps|30|");
  await expect.poll(async () => (await page.getByRole("button", { name: "Open full screen" }).count())).toBe(1);
  await shot(page, "create");

  await page.getByRole("textbox", { name: "Name" }).fill("Sigrid");
  await button(page, "Save Character").click();
  await expect(page.getByText("You’re editing Sigrid.")).toBeVisible();
  const sigrid = async () => (await women()).women.find(({ name }) => name === "Sigrid")!;
  await expect.poll(async () => (await sigrid()).cover).toContain("/api/women/photo"); // it is kept right after she is
  const saved = await sigrid();
  expect(saved).toMatchObject({ images: 3, loras: [], profile: { age: 44, height: 178, city: "Oslo", nationalities: ["NO"] }, cover: expect.stringContaining("/api/women/photo") });

  // Everything is there after a crash of the server.
  await studio.stop();
  await studio.launch();
  await page.reload();
  await tab(page, "Saved Characters").click();
  const cards = page.getByRole("list", { name: "Characters" }).getByRole("listitem");
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText("Norwegian · 44 · 178 cmOslo, Norway");
  await expectLoaded(cards.locator("img"));
  await shot(page, "saved");
  await cards.getByRole("button", { name: /^View gallery/ }).click();
  await expect(page.getByRole("button", { name: "Select Sigrid" })).toHaveCount(1); // one card
  await expect(page.getByRole("button", { name: "Select Sigrid" })).toHaveAttribute("aria-pressed", "true");
  await expect(pictures(page, "Sigrid")).toHaveCount(3);
  await page.getByRole("region", { name: "Settings" }).getByLabel("Clothing", { exact: true }).selectOption("Business suit");
  await page.getByRole("region", { name: "Settings" }).getByLabel("Camera angle", { exact: true }).selectOption("From below");
  await page.getByRole("region", { name: "Settings" }).getByRole("button", { name: "Generate Image" }).click();
  await expect(pictures(page, "Sigrid")).toHaveCount(4);
  await expect.poll(() => calls().at(-1)).toMatch(/44-year-old Norwegian woman.*tailored business suit.*low camera angle/);
});

test("the example, random looks and locks, and a text of one's own", async ({ page }) => {
  await create(page);
  await button(page, "Example: Lucía").click();
  await expect(summary(page)).toContainText("Lucía");
  await expect(text(page)).toHaveValue(/\([a-z ]+ skin:1\.\d+\), \(a 32-year-old Spanish woman from Seville, Andalusia, Spain:0\.2\), tall, about 172 cm tall, .*long wavy dark brown hair.*green eyes.*athletic.*elegant white summer dress.*Plaza de España.*golden hour/);
  await expectLoaded(page.getByRole("button", { name: "Eye color: Green", exact: true }).first().locator("img"));
  const looks = page.getByRole("region", { name: "How she looks" });
  await looks.getByRole("button", { name: "Lock Eye color" }).click();
  await page.getByRole("button", { name: "Lock Where she is from" }).click();
  for (let count = 0; count < 4; count++) {
    await button(page, "Random Woman").click();
    await expect(summary(page)).toContainText("Seville, Andalusia, Spain");
    await expect(summary(page)).toContainText("Eye color: Green");
  }
  await expect(summary(page)).not.toContainText("Lucía");
  await button(page, "Undo").click();
  const before = await text(page).inputValue();
  await text(page).fill(before.replace("realistic skin texture", "a yellow tram behind her"));
  await looks.getByRole("button", { name: /^Hair color: / }).first().click();
  await looks.getByRole("group", { name: "Hair color" }).getByRole("button", { name: "Hair color: Red", exact: true }).click();
  await page.getByRole("region", { name: "The photograph" }).getByRole("button", { name: "Lighting: Night photography" }).count();
  await expect(text(page)).toHaveValue(/copper red hair.*a yellow tram behind her/);
  await expect(page.getByText("Advanced Settings")).toBeVisible();
  await expect(page.getByLabel("Sampler")).toBeHidden();
  await page.reload();
  await tab(page, "Create a Woman").click();
  await expect(text(page)).toHaveValue(/a yellow tram behind her/); // the draft stays
  await button(page, "Reset").click();
  await expect(summary(page)).toContainText("No name yet");
  await button(page, "Undo").click();
  await expect(text(page)).toHaveValue(/a yellow tram behind her/);
  await button(page, "Reset").click();
  await button(page, "Generate Character").click();
  await expect(summary(page)).not.toContainText("No name yet");
  expect(calls()).toEqual([]);
});

test("profiles can be edited, filtered, removed and brought back, also of women with a LoRA", async ({ page }) => {
  const base = { nationalities: ["ES"], country: "ES", city: "Seville", age: 32, height: 172, roll: 1 };
  await post("/api/women", { action: "save-profile", id: `created-${crypto.randomUUID()}`, name: "Lucía", profile: base });
  await post("/api/women", { action: "save-profile", id: `created-${crypto.randomUUID()}`, name: "Greta", profile: { ...base, nationalities: ["DE"], country: "DE", city: "Berlin", age: 61, height: 181 } });
  await page.goto(`${studio.url}/women-studio`);
  const portraits = page.getByRole("list", { name: "Portraits" }).getByRole("listitem");
  await expect(portraits).toHaveCount(3);

  // Vera has a LoRA. What is written down about her is added, and she stays who she is.
  await page.getByRole("button", { name: "Edit profile: Vera" }).click();
  await page.getByRole("button", { name: "All looks and photography…" }).click();
  await expect(page.getByText("You’re editing Vera.")).toBeVisible();
  await expect(button(page, "Random Woman")).toHaveCount(0);
  await expect(text(page)).toHaveValue(/^veraword, A photorealistic professional portrait of an adult woman, natural/);
  await page.getByRole("combobox", { name: "Nationality" }).fill("Spanish");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await page.getByRole("spinbutton", { name: "Age" }).fill("28");
  await page.getByRole("spinbutton", { name: "Age" }).press("Enter");
  await expect(text(page)).toHaveValue(/^veraword, A photorealistic professional portrait of a 28-year-old Spanish woman, natural/);
  await button(page, "Save Changes").click();
  await expect.poll(async () => (await women()).women.find(({ name }) => name === "Vera")).toMatchObject({ profile: { age: 28, nationalities: ["ES"], roll: null }, loras: [{ words: ["veraword"] }] });

  await tab(page, "My Women").click();
  await page.getByText("Filters", { exact: true }).click();
  await page.getByLabel("Filter by nationality").selectOption("Spanish");
  await expect(portraits).toHaveCount(2);
  await page.getByRole("slider", { name: "Age from" }).fill("30");
  await expect(portraits).toHaveCount(1);
  await expect(portraits).toContainText("Lucía");
  await page.getByRole("button", { name: "Clear the filters" }).click();
  await page.getByRole("slider", { name: "Height from" }).fill("180");
  await expect(portraits).toHaveCount(1);
  await expect(portraits).toContainText("Greta");
  await page.getByLabel("Filter by LoRAs").selectOption("with");
  await expect(portraits).toHaveCount(0);

  await tab(page, "Saved Characters").click();
  const cards = page.getByRole("list", { name: "Characters" }).getByRole("listitem");
  await expect(cards).toHaveCount(2);
  await page.getByRole("button", { name: "Profile of Greta", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("Berlin, Germany");
  await expect(page.getByRole("dialog")).toContainText("created-");
  await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
  await page.getByRole("dialog", { name: /Remove Greta/ }).getByRole("button", { name: "Remove" }).click();
  await expect(cards).toHaveCount(1);
  await page.getByText("Removed characters (1)").click();
  await page.getByRole("button", { name: "Bring back Greta" }).click();
  await expect(cards).toHaveCount(2);
  // Someone without a LoRA isn't offered in the Mixer, which needs one.
  await page.goto(`${studio.url}/lora-mixer`);
  await expect(page.getByRole("button", { name: "Select Vera" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Select Lucía" })).toHaveCount(0);
});

test("+ Add Another Woman: a nationality fills in everything, and one more click makes her picture", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto(`${studio.url}/women-studio`);
  const dialog = page.getByRole("dialog", { name: "Create a Woman" });
  const add = page.getByRole("button", { name: "+ Add Another Woman" });
  const card = (name: string) => page.getByRole("list", { name: "Portraits" }).getByRole("listitem").filter({ has: page.getByRole("button", { name: `Select ${name}`, exact: true }) });
  const preview = dialog.getByRole("group", { name: "Character preview" });
  const press = (name: string) => dialog.getByRole("button", { name, exact: true }).click();
  const box = (name: string) => dialog.getByRole("combobox", { name, exact: true });
  const LISTS = ["Hair color", "Hair length", "Eye color", "Skin color", "Body type", "Hairstyle", "Facial expression", "Eyebrows", "Nose shape", "Freckles", "Hair texture", "Undertone", "Posture", "Gaze direction", "Head position"];
  const all = async () => ({
    name: await dialog.getByRole("textbox", { name: "Full name" }).inputValue(), nationality: await box("Nationality").inputValue(), age: await dialog.getByRole("spinbutton", { name: "Age" }).inputValue(), height: await dialog.getByRole("spinbutton", { name: "Height" }).inputValue(),
    country: await box("Country of origin").inputValue(), region: await box("Region of origin").inputValue(), city: await box("City of origin").inputValue(),
    looks: await Promise.all(LISTS.map((each) => valueOf(dialog, each))),
  });
  const choose = async (field: string, typed: string, option: RegExp) => {
    await box(field).fill(typed);
    await dialog.getByRole("option", { name: option }).first().click();
  };
  await add.click();
  for (const way of ["Create from Details", "A LoRA on this computer", "A LoRA file", "From Civitai"]) await expect(dialog.getByRole("button", { name: way, exact: true })).toHaveAttribute("aria-pressed", String(way === "Create from Details"));
  // It never opens empty.
  await expect(box("Nationality")).toHaveValue(/Spanish/);
  const first = await all();
  expect([first.name, first.age, first.height, first.country, first.region, first.city, ...first.looks].filter((each) => !each || each === "Automatic")).toEqual([]);
  await box("Nationality").fill("jap");
  await page.keyboard.press("Escape"); // closes the list, not the form
  await expect(dialog).toBeVisible();

  // Several nationalities. Every field has a value, and the preview says the same.
  for (const [typed, people, country] of [["jap", "Japanese", "Japan"], ["keny", "Kenyan", "Kenya"], ["spanish", "Spanish", "Spain"]]) {
    await choose("Nationality", typed, new RegExp(people));
    await expect(box("Country of origin")).toHaveValue(new RegExp(country));
    const now = await all();
    expect([now.name, now.age, now.height, now.region, now.city, ...now.looks].filter((each) => !each || each === "Automatic")).toEqual([]);
    for (const each of [now.name, `${now.age} years`, `${now.height} cm`, now.region, now.city, ...now.looks, people]) await expect(preview).toContainText(each);
    await expect(dialog.getByTestId("image-prompt")).toHaveValue(new RegExp(`${now.age}-year-old`));
  }
  await expect(dialog.getByText("yours", { exact: true })).toHaveCount(0);
  const spanish = await all();
  await choose("Nationality", "spanish", /Spanish/); // the same once more is somebody else
  expect((await all()).name).not.toBe(spanish.name);
  await shot(page, "auto-desktop");

  // By hand and with a lock.
  await dialog.getByRole("textbox", { name: "Full name" }).fill("Lucía Prado");
  await dialog.getByRole("spinbutton", { name: "Age" }).fill("12");
  await dialog.getByRole("spinbutton", { name: "Age" }).press("Enter");
  await expect(dialog.getByRole("spinbutton", { name: "Age" })).toHaveValue("18"); // nobody is younger
  await dialog.getByRole("slider", { name: "Age slider" }).fill("34");
  await pick(dialog, "Eye color", "Blue"); // she may have green eyes already, and then nothing would change
  await pick(dialog, "Eye color", "Green");
  await dialog.getByRole("button", { name: "Lock Height" }).click();
  await expect(dialog.getByText("yours", { exact: true })).toHaveCount(5); // her age, her eyes, and each field of her name
  const { height } = await all();
  for (const each of ["Generate Complete Profile", "Randomize All", "Surprise Me", "Randomize Appearance", "Randomize Location"]) {
    await press(each);
    expect(await all()).toMatchObject({ name: "Lucía Prado", age: "34", height });
    expect(await valueOf(dialog, "Eye color")).toBe("Green");
  }
  await expect(dialog.getByRole("button", { name: "Randomize Height" })).toBeDisabled();
  await press("Randomize Name");
  await press("Randomize Age");
  const other = await all();
  expect([other.name, other.age]).not.toContain("Lucía Prado");
  expect(other.age).not.toBe("34");
  await press("Reset Form");
  await expect(preview).not.toContainText("No name yet");
  await expect(box("Nationality")).toHaveValue(/Spanish/);
  await expect(dialog.getByText("yours", { exact: true })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Lock Height" })).toHaveAttribute("aria-pressed", "false");
  expect(calls()).toEqual([]);

  // Two actions: the nationality, and the button.
  await choose("Nationality", "norw", /Norwegian/);
  const made = await all();
  await press("Save and Generate");
  await expect(dialog).toHaveCount(0);
  await expect(card(made.name)).toContainText(`Norwegian · ${made.age} · ${made.height} cm`);
  await expect(card(made.name)).toContainText(`${made.city}, Norway`);
  await expect(card(made.name)).toBeInViewport();
  await expectLoaded(card(made.name).locator("img"));
  expect(calls()).toHaveLength(1);
  for (const each of [`${made.age}-year-old`, "Norwegian woman from", made.city, `${made.height} cm tall`, "RealVisXL_V5.0_fp16"]) expect(calls()[0]).toContain(each);
  const saved = (await women()).women.find(({ name }) => name === made.name)!;
  expect(saved.profile).toMatchObject({ nationalities: ["NO"], country: "NO", age: Number(made.age), height: Number(made.height), region: made.region, city: made.city });

  // Everything is there again, also after a restart. A change stays on the same card.
  await studio.stop();
  await studio.launch();
  await page.reload();
  await page.getByRole("button", { name: `Edit profile: ${made.name}` }).click();
  const edit = page.getByRole("dialog", { name: `Edit ${made.name}` });
  await expect(edit.getByRole("textbox", { name: "Full name" })).toHaveValue(made.name);
  for (const [at, list] of LISTS.entries()) expect(await valueOf(edit, list)).toBe(made.looks[at]);
  await expect(edit.getByRole("button", { name: /^(Randomize All|Surprise Me)$/ })).toHaveCount(0); // she stays who she is
  await edit.getByRole("spinbutton", { name: "Age" }).fill("51");
  await edit.getByRole("combobox", { name: "City of origin" }).fill("Trom");
  await edit.getByRole("option", { name: /Tromsø/ }).click();
  await edit.getByRole("button", { name: "Save Changes" }).click();
  await expect(edit).toHaveCount(0);
  await expect(card(made.name)).toContainText("Tromsø, Norway");
  const after = (await women()).women;
  expect(after).toHaveLength(2);
  expect(after.find(({ id }) => id === saved.id)).toMatchObject({ name: made.name, profile: { age: 51, city: "Tromsø", region: "Troms", traits: saved.profile!.traits } });
  expect(calls()).toHaveLength(1);
});

test("a preview becomes her photograph, nobody is saved twice, and women with a LoRA are described in the same way", async ({ page }) => {
  await page.goto(`${studio.url}/women-studio`);
  const dialog = page.getByRole("dialog", { name: "Create a Woman" });
  const add = page.getByRole("button", { name: "+ Add Another Woman" });
  const cards = page.getByRole("list", { name: "Portraits" }).getByRole("listitem");
  await add.click();
  await dialog.getByRole("combobox", { name: "Nationality" }).fill("ital");
  await dialog.getByRole("option", { name: /Italian/ }).click();
  await dialog.getByRole("textbox", { name: "Full name" }).fill("Mara Bassi");
  await dialog.getByRole("button", { name: "Generate Preview" }).click();
  await expectLoaded(dialog.getByRole("button", { name: "Open full screen" }).getByRole("img"));
  expect(calls().at(-1)).toContain("|--steps|20|");
  await dialog.getByRole("button", { name: "Save Woman" }).dblclick();
  await expect(cards.filter({ hasText: "Mara Bassi" })).toHaveCount(1);
  const mara = (await women()).women.find(({ name }) => name === "Mara Bassi")!;
  expect(mara).toMatchObject({ images: 1, cover: expect.stringContaining("/api/women/photo") });
  const twin = await post("/api/women", { action: "save-profile", id: `created-${crypto.randomUUID()}`, name: "Mara Bassi", profile: mara.profile });
  expect(twin.error).toContain("already in the studio");
  expect((await women()).women).toHaveLength(2);
  await add.click();
  await dialog.getByRole("button", { name: "Randomize All" }).click();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await add.click();
  await expect(dialog.getByRole("group", { name: "Character preview" })).not.toContainText("No name yet");
  await expect(dialog.getByRole("combobox", { name: "Nationality" })).toHaveValue(/Italian/); // as the last one
  await expect(dialog.getByRole("textbox", { name: "Full name" })).not.toHaveValue(/^(Mara Bassi)?$/);
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();

  // Nothing about her is filled in by itself.
  await page.getByRole("button", { name: "Edit profile: Vera" }).click();
  const edit = page.getByRole("dialog", { name: "Edit Vera" });
  await edit.getByRole("combobox", { name: "Nationality" }).fill("Ital");
  await edit.getByRole("option", { name: /Italian/ }).click();
  await edit.getByRole("spinbutton", { name: "Height" }).fill("170");
  await pick(edit, "Eye color", "Blue");
  await edit.getByRole("button", { name: "Save", exact: true }).click();
  await expect(edit).toHaveCount(0);
  await expect(cards.filter({ hasText: "Vera" })).toContainText("Italian · 170 cm");
  expect((await women()).women.find(({ name }) => name === "Vera")).toMatchObject({ profile: { nationalities: ["IT"], age: null, city: "", height: 170, traits: { eyes: "blue", hair: "auto" }, roll: null }, loras: [{ words: ["veraword"] }] });
});

test("the form itself is filled in for twelve nationalities, quickly one after another, and after an older version", async ({ page }) => {
  const auto = Object.fromEntries("skin eyes hair length hairstyle face brows lips body makeup".split(" ").map((each) => [each, "auto"]));
  const old = { id: `created-${crypto.randomUUID()}`, name: "", profile: { nationalities: ["AF"], country: null, region: "", city: "", age: 30, height: 168, traits: auto, accessories: [], roll: 5 }, prefs: {}, locks: [] };
  await page.addInitScript((text) => { if (!sessionStorage.getItem("seeded")) { localStorage.setItem("azulejo.new-woman", text); sessionStorage.setItem("seeded", "1"); } }, JSON.stringify(old));
  await page.goto(`${studio.url}/women-studio`);
  const dialog = page.getByRole("dialog", { name: "Create a Woman" });
  const add = page.getByRole("button", { name: "+ Add Another Woman" });
  const preview = dialog.getByRole("group", { name: "Character preview" });
  const box = (name: string) => dialog.getByRole("combobox", { name, exact: true });
  const PLACES = ["Country of origin", "Region of origin", "City of origin"];
  const whole = async (people: string, country: string) => {
    await expect(box("Nationality")).toHaveValue(new RegExp(people));
    await expect(box("Country of origin")).toHaveValue(new RegExp(country));
    const values = [await dialog.getByRole("textbox", { name: "Full name" }).inputValue(), ...(await Promise.all(PLACES.slice(1).map((each) => box(each).inputValue())))];
    const lists = await dialog.locator("select:not(details:not([open]) select)").evaluateAll((all) => (all as HTMLSelectElement[]).map((each) => [each.value, each.selectedOptions[0].text]));
    expect(lists).toHaveLength(26);
    const cards = await Promise.all(["Hair color", "Eye color", "Skin color", "Hairstyle", "Facial expression"].map((each) => valueOf(dialog, each)));
    expect([...values, ...cards, ...lists.flat()].filter((each) => !each || /^auto/i.test(each)), people).toEqual([]);
    for (const label of ["Age", "Height"]) {
      const typed = await dialog.getByRole("spinbutton", { name: label }).inputValue();
      expect(typed).toMatch(/^\d+$/);
      await expect(dialog.getByRole("slider", { name: `${label} slider` })).toHaveValue(typed);
    }
    for (const each of [...values, ...cards, ...lists.map(([, text]) => text)]) await expect(preview).toContainText(each);
    return values[0];
  };
  await add.click();
  const laila = await whole("Afghan", "Afghanistan"); // without choosing anything again
  await page.reload();
  await add.click();
  expect(await whole("Afghan", "Afghanistan")).toBe(laila);

  const ALL = [["Afghan", "Afghanistan"], ["Spanish", "Spain"], ["German", "Germany"], ["Italian", "Italy"], ["Brazilian", "Brazil"], ["Japanese", "Japan"], ["Colombian", "Colombia"], ["Norwegian", "Norway"], ["French", "France"], ["Moroccan", "Morocco"], ["Indian", "India"], ["Mexican", "Mexico"]];
  const choose = async (people: string) => { await box("Nationality").fill(people); await page.keyboard.press("Enter"); };
  for (const [people, country] of ALL) { await choose(people); await whole(people, country); }
  for (const [people] of ALL) await choose(people); // without waiting: the last one counts
  await whole("Mexican", "Mexico");

  // Every list still takes a choice, and Automatic is answered with a value.
  for (const list of await dialog.locator("select:not(details:not([open]) select)").all()) {
    await list.selectOption({ index: 2 });
    expect(await list.evaluate((each: HTMLSelectElement) => each.selectedIndex)).toBe(2);
    await list.selectOption("auto");
    await expect(list).not.toHaveValue("auto");
  }
  await whole("Mexican", "Mexico");
  expect(calls()).toEqual([]);
});

for (const [name, width] of [["phone", 390], ["tablet", 820], ["laptop", 1280]] as const) {
  test(`the details form fits on a ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(`${studio.url}/women-studio`);
    await page.getByRole("button", { name: "+ Add Another Woman" }).click();
    const dialog = page.getByRole("dialog");
    expect(await dialog.evaluate((each) => each.scrollWidth - each.clientWidth)).toBeLessThanOrEqual(0);
    for (const each of ["Save and Generate", "Save Woman", "Generate Preview", "Cancel"]) await expect(dialog.getByRole("button", { name: each, exact: true })).toBeInViewport();
    const [left, right] = [await dialog.getByRole("combobox", { name: "Nationality" }).boundingBox(), await dialog.getByRole("combobox", { name: "Native language" }).boundingBox()];
    expect(right!.y > left!.y + 20).toBe(name === "phone"); // one column there, two elsewhere
    await expect(dialog.getByRole("combobox", { name: "Nationality" })).toBeInViewport(); // the one thing to do is in sight
    await dialog.getByRole("combobox", { name: "Nationality" }).fill("spanish");
    await dialog.getByRole("option", { name: /Spanish/ }).click();
    expect(await dialog.evaluate((each) => each.scrollWidth - each.clientWidth)).toBeLessThanOrEqual(0);
    await shot(page, `details-${name}`);
  });
}

for (const [name, width, height] of [["phone", 390, 844], ["tablet", 820, 1180], ["laptop", 1280, 800], ["large", 1920, 1080]] as const) {
  test(`fits on a ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await create(page);
    await button(page, "Example: Lucía").click();
    for (const each of ["Create a Woman", "Saved Characters", "My Women"]) {
      await tab(page, each).click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), each).toBeLessThanOrEqual(0);
    }
    await tab(page, "Create a Woman").click();
    await expect(button(page, "Generate Image")).toBeInViewport();
    // Every picture that comes with the page is there.
    const broken: string[] = [];
    page.on("response", (response) => { if (response.status() >= 400) broken.push(response.url()); });
    for (const list of ["Appearance", "Photography"]) for (const each of await page.getByRole("list", { name: list }).getByRole("listitem").all()) await each.getByRole("button").first().click();
    await page.waitForTimeout(500);
    if (!process.env.AZULEJO_NO_PICTURES) expect(broken).toEqual([]);
    await shot(page, `create-${name}`);
  });
}

test("a character without a picture gets one when asked, and stays the same woman in others", async ({ page }) => {
  const id = "created-22222222-2222-4222-8222-222222222222";
  const traits = { skin: "olive", eyes: "green", hair: "white", length: "long", hairstyle: "bun", face: "long", brows: "soft", lips: "natural", body: "average", makeup: "none" };
  await post("/api/women", { action: "save-profile", id, name: "Era Gashi", photo: null, prefs: { look: { camera: "half-body", clothing: "summer-dress" } }, profile: { nationalities: ["AL"], country: "AL", region: "Vlorë County", city: "Vlorë", age: 78, height: 160, occupation: "", personality: [], traits, accessories: [], context: true, roll: 3 } });
  const before = JSON.stringify((await women()).women.find((each) => each.id === id)!.profile);
  await page.goto(`${studio.url}/women-studio`);
  const card = page.getByRole("list", { name: "Portraits" }).getByRole("listitem").filter({ hasText: "Era Gashi" });
  for (const each of ["🇦🇱", "Albanian · 78 · 160 cm", "Vlorë, Albania"]) await expect(card).toContainText(each);
  for (const each of [/^Generate Image/, /^View gallery/, /^Edit profile/, /^Favorite/]) await expect(card.getByRole("button", { name: each })).toBeVisible();
  await card.getByRole("button", { name: /^Select/ }).click();
  const first = page.getByRole("button", { name: "Generate Profile Picture: Era Gashi" });
  await expect(first).toHaveCount(2); // on her card and in the large frame
  expect(calls()).toHaveLength(0); // nothing is made by itself
  await shot(page, "no-picture");
  await card.getByRole("button", { name: /^Generate Profile Picture/ }).click();
  await expect(pictures(page, "Era Gashi")).toHaveCount(1);
  await expect(card.locator("img")).toBeVisible();
  await expect(first).toHaveCount(0);
  for (const each of ["78-year-old Albanian woman", "(green eyes, green irises:1.35)", "light summer dress", "|-n|"]) expect(calls()[0]).toContain(each);
  const cover = await card.locator("img").getAttribute("src");

  const same = page.getByRole("region", { name: "Same character" });
  await expect(same.getByRole("switch", { name: "Keep Same Character" })).toBeChecked();
  const change = async (name: string, choose: () => Promise<void>) => {
    const made = calls().length;
    await same.getByRole("button", { name, exact: true }).click();
    await choose();
    await page.getByRole("dialog").getByRole("button", { name: "Generate Photo" }).click();
    await expect.poll(() => calls().length).toBe(made + 1);
    return calls().at(-1)!;
  };
  expect(await change("Change Clothing", () => page.getByRole("button", { name: "Business suit" }).click())).toContain("wearing tailored business suit");
  expect(await change("Change Location", () => page.getByRole("textbox", { name: "Or in your own words" }).fill("in a small harbor cafe"))).toMatch(/tailored business suit.*in a small harbor cafe/);
  expect(await change("Change Pose", () => page.getByRole("button", { name: "Sitting" }).click())).toMatch(/tailored business suit, sitting.*in a small harbor cafe/);
  expect(await change("Change Expression", () => page.getByRole("button", { name: "Happy" }).click())).toMatch(/sitting, happy, laughing expression.*in a small harbor cafe/);
  await same.getByRole("button", { name: "Generate Another Photo" }).click();
  await expect(pictures(page, "Era Gashi")).toHaveCount(6);
  await expect.poll(() => calls().length).toBe(6);
  for (const call of calls()) expect(call).toMatch(/-skinned woman:1\.(?:25|3|35|45)\), \([a-z ]+ skin:1\.\d+\), \(a 78-year-old Albanian woman from Vlorë, Vlorë County, Albania:0\.2\)/);
  expect(new Set(calls().map((call) => /--seed\|(\d+)/.exec(call)![1])).size).toBe(6);
  // Her card and her profile are as they were, until she gets another picture.
  expect(await card.locator("img").getAttribute("src")).toBe(cover);
  expect(JSON.stringify((await women()).women.find((each) => each.id === id)!.profile)).toBe(before);
  await shot(page, "same-character");
  await expect(page.getByRole("button", { name: "Cancel" })).toHaveCount(0);
  await same.getByRole("button", { name: "Choose Profile Picture" }).click();
  await page.getByRole("button", { name: "Use picture 1 as her profile picture" }).click();
  await expect(card.locator("img")).toHaveAttribute("src", /\/api\/women\/photo/);
  const settings = (await (await fetch(`${studio.url}/api/jobs`)).json()) as { jobs: { settings: { face: { seed: number; keep: boolean } } }[] };
  expect(new Set(settings.jobs.map(({ settings }) => settings.face.seed)).size).toBe(1);
  await same.getByRole("switch", { name: "Keep Same Character" }).uncheck();
  await same.getByRole("button", { name: "Generate Another Photo" }).click();
  await expect.poll(async () => ((await (await fetch(`${studio.url}/api/jobs`)).json()) as typeof settings).jobs[0].settings.face).toMatchObject({ seed: null, keep: false });
});

test("a deleted picture doesn't come back, and none is made instead", async ({ page }) => {
  const id = "created-33333333-3333-4333-8333-333333333333";
  await post("/api/women", { action: "save-profile", id, name: "Mira Kola", photo: null, prefs: {}, profile: { nationalities: ["AL"], country: "AL", region: "", city: "Tirana", age: 35, height: 170, occupation: "", personality: [], traits: {}, accessories: [], context: true, roll: 3 } });
  await page.goto(`${studio.url}/women-studio`);
  const card = page.getByRole("list", { name: "Portraits" }).getByRole("listitem").filter({ hasText: "Mira Kola" });
  await card.getByRole("button", { name: /^Generate Profile Picture/ }).click();
  await expect(card.locator("img")).toBeVisible();
  const made = calls().length;
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  await expect(card.getByRole("button", { name: /^Generate Profile Picture/ })).toBeVisible();
  await page.reload();
  await expect(card.getByRole("button", { name: /^Generate Profile Picture/ })).toBeVisible();
  expect(calls()).toHaveLength(made);
});
