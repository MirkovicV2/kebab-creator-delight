import { defineConfig, devices } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
process.env.DEJAVU_E2E_TOKEN ??= randomUUID();
export default defineConfig({
  testDir: "./e2e",
  outputDir: path.join(tmpdir(), "deja-vu-orders-playwright"),
  workers: 1,
  timeout: 120000,
  expect: { timeout: 20000 },
  use: { baseURL: "http://127.0.0.1:4175", trace: "retain-on-failure" },
  projects: [
    { name: "desktop", testIgnore: "**/orders.spec.ts", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["iPhone 13"], defaultBrowserType: "chromium" } },
  ],
  webServer: {
    command: "node scripts/e2e-server.mjs",
    url: "http://127.0.0.1:4175",
    timeout: 150000,
    reuseExistingServer: false,
  },
});
