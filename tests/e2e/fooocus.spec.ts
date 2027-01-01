import { spawn } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import path from "node:path";
import { FakeFooocus } from "../support/fakeFooocus";
import { expect, StudioServer, test } from "./studio";

test.skip(process.platform !== "linux");

test("Fooocus is started, opened, restarted and stopped from the studio", async ({ page, problems }) => {
  const port = await new Promise<number>((resolve) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(Math.min(port, 65000)));
    });
  });
  const fake = new FakeFooocus(port);
  fake.checkpoint("liked.safetensors");
  fake.lora("blue.safetensors");
  const manager = spawn("python3", ["-I", "-B", fake.tool, "serve", fake.socket]);
  const studio = await StudioServer.start({ AZULEJO_FOOOCUS: fake.socket });
  try {
    await expect.poll(() => existsSync(fake.socket)).toBe(true);
    await page.goto(studio.url);
    await page.getByRole("navigation", { name: "Sections" }).getByRole("link", { name: "Fooocus", exact: true }).click();
    const main = page.getByRole("main");
    await expect(main.getByRole("status")).toHaveText("Stopped");
    await main.getByRole("button", { name: "Start Fooocus" }).click();
    await expect(main.getByRole("status")).toHaveText("Running");
    await expect(main.getByRole("link", { name: "Open Fooocus" })).toHaveAttribute("href", /^http:\/\/127\.0\.0\.1:\d+$/);
    await main.getByText("LoRAs: 1").click();
    await expect(main.getByText("blue.safetensors")).toBeVisible();

    fake.lora("green.safetensors");
    await main.getByRole("button", { name: "Look again" }).click();
    await expect(main.getByText("LoRAs: 2")).toBeVisible();

    await main.getByRole("button", { name: "Restart", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Restart" }).click();
    await expect(main.getByRole("button", { name: "Restarting…" })).toBeVisible();
    await expect(main.getByRole("status")).toHaveText("Running");
    await main.getByRole("button", { name: "Stop", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Stop" }).click();
    await expect(main.getByRole("status")).toHaveText("Stopped");

    writeFileSync(path.join(fake.app, "broken"), "");
    await main.getByRole("button", { name: "Start Fooocus" }).click();
    await expect(main.getByRole("alert")).toContainText("too little free memory");
    await expect(main.getByRole("status")).toHaveText("Stopped after an error");
    expect(problems).toEqual([]);
  } finally {
    manager.kill();
    await studio.dispose();
    await fake.dispose();
  }
});

test("without a connection, the studio says how to make one", async ({ studio, page }) => {
  await page.goto(`${studio.url}/#/fooocus`);
  await expect(page.getByText("./run.sh fooocus")).toBeVisible();
  await expect(page.getByRole("button", { name: "Start Fooocus" })).toHaveCount(0);
});
