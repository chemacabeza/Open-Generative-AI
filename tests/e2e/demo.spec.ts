import { readFileSync } from "node:fs";
import { inspectImage } from "../../src/lib/server/image";
import { expect, expectLoaded, generate, history, picture, preview, prompt, test } from "./studio";

const EXAMPLE = "A cobalt sun above terracotta hills, ivory sky, hand-printed texture.";

test("generate, reload while pending, finish and download", async ({ page, studio }) => {
  await page.goto(studio.url);
  await page.getByRole("button", { name: "Try an example" }).click();
  await expect(prompt(page)).toHaveValue(EXAMPLE);
  await page.getByText("4:3", { exact: true }).click();
  await generate(page).dblclick(); // a double click must not start two
  await expect(history(page)).toHaveCount(1);
  await expect(history(page)).toHaveAttribute("data-status", /submitting|queued|processing/);

  await page.reload();
  await expect(history(page)).toHaveAttribute("data-status", /queued|processing/);
  await expect(page.getByRole("status")).toContainText(/Queued|Processing/);
  await expect(history(page)).toHaveAttribute("data-status", "completed");
  await expect(page.getByRole("status")).toContainText("Completed");
  await expect(picture(preview(page))).toHaveAttribute("alt", `Demo artwork for the prompt: ${EXAMPLE}`);
  await expectLoaded(picture(preview(page)));
  await expect(preview(page).getByText("Demo", { exact: true })).toBeVisible();

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    preview(page).getByRole("link", { name: "Download" }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.png$/);
  expect(inspectImage(readFileSync(await download.path()))).toMatchObject({ mime: "image/png", width: 1152, height: 864 });
  expect(studio.stored()).toEqual({ rows: 1, submissions: 1, demoJobs: 1, images: 1 });
});

test("recovers in two tabs when the first response is lost", async ({ page, context, studio }) => {
  await page.goto(studio.url);
  await prompt(page).fill("a lost answer");
  let recorded!: () => void;
  const serverHasIt = new Promise<void>((resolve) => (recorded = resolve));
  let posts = 0;
  await context.route("**/api/jobs", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    posts++;
    await route.fetch(); // the server records the job, but the page never hears back
    recorded();
  });
  await generate(page).click();
  await serverHasIt;
  await expect(generate(page)).toBeDisabled();
  expect(await page.evaluate(() => localStorage.getItem("azulejo.outbox"))).toContain("a lost answer");

  const second = await context.newPage();
  await Promise.all([page.reload(), second.goto(studio.url)]);
  for (const tab of [page, second]) {
    await expect(history(tab)).toHaveCount(1);
    await expect(history(tab)).toHaveAttribute("data-status", "completed");
    await expectLoaded(picture(preview(tab)));
    await expect(generate(tab)).toBeEnabled();
    expect(await tab.evaluate(() => localStorage.getItem("azulejo.outbox"))).toBe("[]");
  }
  expect(posts).toBe(1);
  expect(studio.stored()).toEqual({ rows: 1, submissions: 1, demoJobs: 1, images: 1 });
});

test("says so when a request never reached the server", async ({ page, studio }) => {
  await page.goto(studio.url);
  await prompt(page).fill("lost on the way");
  await page.route("**/api/jobs", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
  await generate(page).click();
  await expect(page.getByRole("alert").filter({ hasText: "never reached the studio server" })).toBeVisible();
  await expect(prompt(page)).toHaveValue("lost on the way");
  await expect(generate(page)).toBeEnabled();
  expect(studio.stored().rows).toBe(0);
});

test("survives a server crash with finished and pending images", async ({ page, studio }) => {
  await page.goto(studio.url);
  await prompt(page).fill("finished before the crash");
  await generate(page).click();
  await expect(history(page)).toHaveAttribute("data-status", "completed");
  await prompt(page).fill("pending during the crash");
  await generate(page).click();
  await expect(history(page)).toHaveCount(2);
  await expect(history(page).first()).toHaveAttribute("data-status", /queued|processing/);

  await studio.stop();
  await expect(page.getByRole("alert").filter({ hasText: "isn’t answering" })).toBeVisible();
  await studio.launch();
  await expect(history(page).first()).toHaveAttribute("data-status", "completed"); // the open page reconnects by itself
  await expect(page.getByRole("alert").filter({ hasText: "isn’t answering" })).toBeHidden();

  await page.reload();
  await history(page).last().getByRole("button").click();
  await expect(picture(preview(page))).toHaveAttribute("alt", /finished before the crash/);
  await expectLoaded(picture(preview(page)));
  expect(studio.stored()).toEqual({ rows: 2, submissions: 2, demoJobs: 2, images: 2 });
});

test("reuse settings, generate again and delete one", async ({ page, context, studio }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(studio.url);
  await prompt(page).fill("the same prompt twice");
  await page.getByText("9:16", { exact: true }).click();
  await generate(page).click();
  await expect(history(page)).toHaveAttribute("data-status", "completed");

  await preview(page).getByRole("button", { name: "Copy prompt" }).click();
  await expect(preview(page).getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("the same prompt twice");

  await page.reload(); // the form starts empty again
  await expect(prompt(page)).toHaveValue("");
  await preview(page).getByRole("button", { name: "Reuse settings" }).click();
  await expect(prompt(page)).toHaveValue("the same prompt twice");
  await expect(page.getByRole("radio", { name: "9:16" })).toBeChecked();
  expect(studio.stored().rows).toBe(1); // reusing starts nothing

  await generate(page).click();
  await expect(history(page)).toHaveCount(2);
  await expect(history(page).first()).toHaveAttribute("data-status", "completed");
  const [newest, oldest] = await history(page).evaluateAll((items) => items.map((item) => item.dataset.job));
  expect(newest).not.toBe(oldest);

  await preview(page).getByRole("button", { name: "Delete" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await expect(history(page)).toHaveCount(2);
  await preview(page).getByRole("button", { name: "Delete" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  await expect(history(page)).toHaveCount(1);
  await expect(history(page)).toHaveAttribute("data-job", oldest!);
  await page.reload();
  await expect(history(page)).toHaveAttribute("data-job", oldest!);
  await expectLoaded(picture(preview(page)));
  expect(studio.stored()).toMatchObject({ rows: 1, submissions: 2, images: 1 });
});

test("blank and failing prompts are explained and kept", async ({ page, studio }) => {
  await page.goto(studio.url);
  await prompt(page).fill("   ");
  await generate(page).click();
  await expect(page.getByText("Write a prompt first.")).toBeVisible();
  await expect(prompt(page)).toBeFocused();
  expect(studio.stored().rows).toBe(0);

  await prompt(page).fill("a tile [demo:fail]");
  await generate(page).click();
  await expect(page.getByRole("heading", { name: "This image wasn’t made" })).toBeVisible();
  await expect(preview(page).getByText(/failed on purpose/).first()).toBeVisible();
  await expect(prompt(page)).toHaveValue("a tile [demo:fail]");
  await expect(page.getByRole("radio", { name: "MuAPI Cloud" })).toBeDisabled();
  await expect(page.getByText(/add MUAPI_API_KEY to .env.local/)).toBeVisible();
});

test("works from the keyboard", async ({ page, studio }) => {
  await page.goto(studio.url);
  const skip = page.getByRole("button", { name: "Skip the menu" });
  await page.keyboard.press("Tab");
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport({ ratio: 1 });
  const settings = page.getByRole("button", { name: "Settings", exact: true });
  await settings.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Settings" }).getByText("No key yet.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(settings).toBeFocused();
  await skip.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab"); // Studio or cloud models
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Try an example" })).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(prompt(page)).toBeFocused();
  await page.keyboard.press("Tab"); // Improve the prompt
  await page.keyboard.press("Tab");
  await expect(page.getByRole("radio", { name: "Demo" })).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("radio", { name: "4:3" })).toBeChecked();
  const outline = await page.locator("label", { hasText: "4:3" }).evaluate((node) => getComputedStyle(node).outlineStyle);
  expect(outline).toBe("solid");
  await page.keyboard.press("Tab"); // Presets
  await page.keyboard.press("Tab"); // How many
  await page.keyboard.press("Tab");
  await expect(generate(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(history(page)).toHaveCount(1);
});

for (const width of [390, 1440]) {
  test(`fits a ${width}px screen, even with a very long prompt`, async ({ page, studio }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(studio.url);
    await prompt(page).fill(`${"tilework".repeat(40)} ${"a long description of a tiled courtyard ".repeat(35)}`);
    await expect(generate(page)).toBeInViewport({ ratio: 1 });
    await generate(page).click();
    await expect(history(page)).toHaveAttribute("data-status", "completed");
    await expectLoaded(picture(preview(page)));
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBe(0);
    await expect(generate(page)).toBeInViewport({ ratio: 1 });
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/long-${width}.png`, fullPage: true });
  });
}
