import { defineConfig } from "@playwright/test";

// Run through scripts/desktop-smoke.mjs, which provides the packaged app, a display and an offline network.
export default defineConfig({
  testDir: "tests/desktop",
  outputDir: process.env.AZULEJO_SMOKE_OUTPUT,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  workers: process.env.AZULEJO_SMOKE_DIALOGS ? 1 : 4, // native dialogs share one keyboard focus
  reporter: "list",
});
