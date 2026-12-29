import { MOVED, STUDIO_IDS, STUDIOS, studioPath } from "../../src/lib/studios";
import { SECTION_LABEL } from "../../src/lib/sections";
import { TEST_KEY } from "../support/fakeMuapi";
import { expect, test } from "./studio";

// The studios show MuAPI's own example pictures and films. Nothing else may come from outside.
test.use({ pictureHosts: ["cdn.muapi.ai", "d3adwkbyhxyrtq.cloudfront.net"] });

for (const id of STUDIO_IDS) {
  test(`${STUDIOS[id].label} opens in the app's frame`, async ({ live, page }) => {
    await page.goto(live.studio.url + studioPath(id));
    await expect(page.getByRole("main").getByRole("heading", { level: 2, name: STUDIOS[id].label }).first()).toBeVisible();
    await expect(page.getByRole("navigation").getByRole("link", { name: STUDIOS[id].label, exact: true })).toHaveAttribute("aria-current", "page");
    await expect(page.locator(".studio-frame")).not.toContainText("Opening…");
    await expect(page.getByText("This studio ran into a problem")).toHaveCount(0);
    expect(await page.locator(".studio-frame").innerText()).not.toBe("");
    expect(await page.content()).not.toContain(TEST_KEY);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}

test("what floats over a studio stays inside its frame", async ({ live, page }) => {
  await page.goto(`${live.studio.url}/studio/layers`);
  const box = page.getByPlaceholder(/edit image or split layers/);
  await expect(box).toBeVisible();
  const [frame, field] = await Promise.all([page.locator(".studio-frame").boundingBox(), box.boundingBox()]);
  expect(field!.x).toBeGreaterThan(frame!.x);
});

test("the pages of an agent and a workflow open", async ({ live, page }) => {
  for (const path of ["/agents/create", "/agents/edit/a1", "/agents/helper", "/agents/helper/c1", "/agents/helper/profile", "/workflow/w1", "/workflow/w1/playground"]) {
    await page.goto(live.studio.url + path);
    await expect(page.locator(".studio-frame"), path).not.toContainText("Opening…");
    await expect(page.getByText("This studio ran into a problem"), path).toHaveCount(0);
  }
});

test("old addresses still lead somewhere useful", async ({ studio, page }) => {
  for (const [tab, section] of Object.entries(MOVED)) {
    await page.goto(`${studio.url}/studio/${tab}`);
    await expect(page.getByRole("main").getByRole("heading", { level: 2, name: SECTION_LABEL[section] })).toBeVisible();
  }
  await page.goto(`${studio.url}/zh/studio/layers`);
  await expect(page).toHaveURL(`${studio.url}/studio/layers`);
  await expect(page.getByLabel("Language")).toHaveValue("zh");
  await page.getByLabel("Language").selectOption("en");
  await expect(page.getByRole("main").getByRole("heading", { level: 2, name: "Layers Studio" }).first()).toBeVisible();
  expect((await page.goto(`${studio.url}/studio/nothing`))?.status()).toBe(404);
});

test("without a key a studio says how to set it up, and links lead back", async ({ studio, page }) => {
  await page.goto(`${studio.url}/studio/cinema`);
  await expect(page.getByRole("status").filter({ hasText: "MUAPI_API_KEY" })).toBeVisible();
  await page.getByRole("navigation").getByRole("link", { name: "History" }).click();
  await expect(page.getByRole("main").getByRole("heading", { level: 2, name: "History" })).toBeVisible();
  await page.getByRole("navigation").getByRole("link", { name: "Layers Studio" }).click();
  await expect(page).toHaveURL(/\/studio\/layers$/);
});

test("a picture made in a cloud studio lands in the history", async ({ live, page }) => {
  await page.goto(`${live.studio.url}/studio/cinema`);
  await page.locator(".studio-frame textarea").first().fill("a lighthouse in the rain");
  await page.locator(".studio-frame").getByRole("button", { name: "Shoot" }).click();
  await expect.poll(() => live.muapi.seen.submissions.length).toBe(1);
  expect(live.muapi.seen.submissions[0].key).toBe(TEST_KEY);
  await expect.poll(() => live.studio.stored().images, { timeout: 15_000 }).toBe(1);
  await page.goto(`${live.studio.url}/#/history`);
  await expect(page.getByRole("main").getByText(/a lighthouse in the rain/).first()).toBeVisible();
  expect(live.muapi.seen.submissions).toHaveLength(1);
});
