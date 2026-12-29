import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "./studio";

test("a video is made with Wan2GP, without the cloud", async ({ studio, page }) => {
  const dir = mkdtempSync(path.join(tmpdir(), "oga-wan-"));
  cpSync(path.resolve(__dirname, "../unit/studios/fake-wan2gp"), dir, { recursive: true });
  mkdirSync(path.join(dir, "defaults"));
  writeFileSync(path.join(dir, "defaults/t2v_1.3B.json"), "{}");
  await page.goto(`${studio.url}/#/video`);
  await page.getByRole("button", { name: "Wan2GP (your computer)" }).click();
  await expect(page.getByText("Wan2GP isn’t set up yet.")).toBeVisible();
  await page.getByLabel("Its folder").fill("/nowhere");
  await page.getByRole("button", { name: "Save and check" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Folder not found");
  await page.getByLabel("Its folder").fill(dir);
  await page.getByLabel(/Its Python/).fill(process.execPath);
  await page.getByRole("button", { name: "Save and check" }).click();
  await expect(page.getByText("Wan2GP is ready, on this computer")).toBeVisible();
  const form = page.getByRole("form", { name: "Wan2GP settings" });
  await form.getByLabel("Prompt", { exact: true }).fill("ok");
  await form.getByRole("button", { name: "Generate", exact: true }).click();
  // The stand-in's file isn't a real video, so what is checked here is that it ran and was judged by its content.
  await expect.poll(() => studio.stored().submissions).toBe(1);
  await page.reload();
  await page.getByRole("button", { name: "Wan2GP (your computer)" }).click();
  await expect(page.getByText("Wan2GP is ready, on this computer")).toBeVisible();
});
