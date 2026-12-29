import { defineConfig, devices } from "@playwright/test";

// Every test starts its own server and data folder (see tests/e2e/studio.ts), so they can run in parallel.
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 45_000,
  expect: { timeout: 12_000 },
  fullyParallel: true,
  workers: 4,
  reporter: "list",
  use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, trace: "retain-on-failure" },
});
