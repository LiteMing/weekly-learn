import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/vps",
  workers: 1,
  timeout: 120000,
  expect: { timeout: 15000 },
  outputDir: "artifacts/vps-browser-results",
  use: {
    ...devices["Pixel 7"],
    browserName: "chromium",
    baseURL: process.env.VPS_BASE_URL || "http://127.0.0.1:18089",
    launchOptions: {
      executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || undefined,
    },
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  ...(process.env.VPS_BASE_URL
    ? {}
    : {
        webServer: {
          command: "node scripts/vps-e2e-server.mjs",
          url: "http://127.0.0.1:18089/__weekly_health",
          reuseExistingServer: false,
        },
      }),
});
