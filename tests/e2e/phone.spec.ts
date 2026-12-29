import { expect, StudioServer, test } from "./studio";

// The cloud studios on small screens: nothing lies over anything else, and everything can be reached.

test.use({ pictureHosts: ["cdn.muapi.ai", "d3adwkbyhxyrtq.cloudfront.net"] });
let studio: StudioServer;
test.beforeAll(async () => void (studio = await StudioServer.start()));
test.afterAll(() => studio.dispose());

for (const [width, height] of [[390, 844], [820, 1180]]) {
  for (const [id, words] of [["vibe-motion", "Generate animated motion graphics"], ["marketing", "Describe your scene, upload your product"], ["clipping", "Extract viral highlights"], ["cinema", "What would you shoot"]]) {
    test(`${id} keeps its words away from the prompt at ${width} pixels`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto(`${studio.url}/studio/${id}`);
      const text = page.getByText(words).first(), composer = page.locator(".prompt-composer-panel").first();
      await expect(text).toBeVisible();
      await expect.poll(async () => { const [above, below] = [await text.boundingBox(), await composer.boundingBox()]; return above!.y + above!.height <= below!.y; }).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    });
  }

  test(`the canvas of Layers is free at ${width} pixels, and its settings open and close`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto(`${studio.url}/studio/layers`);
    const settings = page.getByText("Resolution", { exact: true });
    const show = page.getByRole("button", { name: "Layer Decomposition", exact: true });
    await expect(page.getByPlaceholder(/^Describe how to edit image/)).toBeVisible();
    expect((await page.locator(".studio-frame > .dark > div").first().boundingBox())!.height).toBeGreaterThan(600);
    await expect(settings).toHaveCount(0);
    await show.click();
    await expect(settings).toBeInViewport();
    await page.getByTitle("Close Panel").click();
    await expect(settings).toHaveCount(0);
    await expect(show).toBeVisible();
  });

  test(`everything in AI Influencer can be reached at ${width} pixels`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto(`${studio.url}/studio/ai-influencer`);
    const generate = page.getByRole("button", { name: "Generate Character" });
    await generate.scrollIntoViewIfNeeded();
    const box = (await generate.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
  });
}
