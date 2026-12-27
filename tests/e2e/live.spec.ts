import { expect, expectLoaded, generate, history, picture, preview, prompt, test } from "./studio";

// "Live" here means the real MuAPI client talking to a local fake. No credits are used.

test("a temporary status failure recovers without a second charge", async ({ page, live: { studio, muapi } }) => {
  muapi.plan.check = ["processing", "error", "drop", "completed"];
  await page.goto(studio.url);
  await expect(page.getByRole("radio", { name: "Demo" })).toBeChecked(); // live is never the default
  await page.getByRole("form").getByText("MuAPI Cloud", { exact: true }).click();
  await page.getByLabel("Model").selectOption("Imagen 4 Fast");
  await expect(page.getByRole("radio", { name: "21:9" })).toHaveCount(0);
  await page.getByText("16:9", { exact: true }).click();
  await prompt(page).fill("a patient tile");
  await generate(page).click();
  await expect(preview(page).getByText(/Trying again; this doesn't cost anything/).first()).toBeVisible();
  await page.reload();
  await expect(history(page)).toHaveAttribute("data-status", "completed", { timeout: 25_000 });
  await expectLoaded(picture(preview(page)));
  await expect(preview(page).getByText("3 credits")).toBeVisible();
  expect(muapi.seen.submissions).toMatchObject([
    { path: "/api/v1/google-imagen4-fast", body: { prompt: "a patient tile", aspect_ratio: "16:9" } },
  ]);
  expect(await page.content()).not.toContain("test-key");
});

test("a rejected request fails clearly and never becomes a demo image", async ({ page, live: { studio, muapi } }) => {
  muapi.plan.submit = ["no-credits"];
  await page.goto(studio.url);
  await page.getByRole("form").getByText("MuAPI Cloud", { exact: true }).click();
  await prompt(page).fill("a refused tile");
  await generate(page).click();
  await expect(preview(page).getByText(/enough credits/).first()).toBeVisible();
  await expect(history(page)).toHaveAttribute("data-status", "failed");
  await expect(prompt(page)).toHaveValue("a refused tile");
  await page.reload();
  await expect(history(page)).toHaveAttribute("data-status", "failed");
  expect(muapi.seen.submissions).toHaveLength(1);
  expect(studio.stored()).toMatchObject({ demoJobs: 0, images: 0 });
});

test("an uncertain submission is never resent, and warns before a new charge", async ({ page, live: { studio, muapi } }) => {
  muapi.plan.submit = ["drop", "accept"];
  await page.goto(studio.url);
  await page.getByRole("form").getByText("MuAPI Cloud", { exact: true }).click();
  await prompt(page).fill("a doubtful tile");
  await generate(page).click();
  await expect(page.getByRole("heading", { name: "Submission unconfirmed" })).toBeVisible();

  await page.reload();
  await studio.stop();
  await studio.launch();
  await page.reload();
  await expect(history(page)).toHaveAttribute("data-status", "unconfirmed");
  expect(muapi.seen.submissions).toHaveLength(1);

  await preview(page).getByRole("button", { name: "Reuse settings" }).click();
  await generate(page).click();
  const warning = page.getByRole("dialog", { name: "You could be charged twice" });
  await warning.getByRole("button", { name: "Cancel" }).click();
  expect(muapi.seen.submissions).toHaveLength(1);

  await generate(page).click();
  await warning.getByRole("button", { name: "Generate anyway" }).click();
  await expect(history(page)).toHaveCount(2);
  await expect(history(page).first()).toHaveAttribute("data-status", "completed");
  await expect(history(page).last()).toHaveAttribute("data-status", "unconfirmed");
  expect(muapi.seen.submissions).toHaveLength(2);
});

test("a crash while submitting is shown as unconfirmed", async ({ page, live: { studio, muapi } }) => {
  muapi.plan.submit = ["hang"];
  await page.goto(studio.url);
  await page.getByRole("form").getByText("MuAPI Cloud", { exact: true }).click();
  await prompt(page).fill("a crashed tile");
  await generate(page).click();
  await expect.poll(() => muapi.seen.submissions.length).toBe(1);
  await studio.stop();
  await studio.launch();
  await page.reload();
  await expect(history(page)).toHaveAttribute("data-status", "unconfirmed");
  expect(muapi.seen.submissions).toHaveLength(1);
});

test("other websites can't use the studio", async ({ live: { studio, muapi } }) => {
  const body = JSON.stringify({ requestId: crypto.randomUUID(), mode: "live", model: "nano-banana", prompt: "x", aspectRatio: "1:1" });
  const send = (headers: Record<string, string>) =>
    fetch(`${studio.url}/api/jobs`, { method: "POST", headers, body }).then((response) => response.status);
  expect(await send({ "Content-Type": "application/json", Origin: "https://evil.example" })).toBe(403);
  expect(await send({ "Content-Type": "text/plain" })).toBe(415);
  expect(muapi.seen.submissions).toHaveLength(0);
});
