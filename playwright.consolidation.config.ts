import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests/preview",
  outputDir: "artifacts/u3-preview/test-results",
  workers: 1,
  timeout: 60000,
  expect: { timeout: 10000 },
  use: {
    baseURL: "http://127.0.0.1:5177",
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
    launchOptions: { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH },
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  webServer: {
    command: "node scripts/local-preview.mjs",
    url: "http://127.0.0.1:5177/api/config",
    timeout: 60000,
    reuseExistingServer: false,
    env: {
      VITE_PORT: "5177",
      API_PORT: "18091",
      PREVIEW_DB: `artifacts/u3-preview/e2e-${Date.now()}.sqlite`,
    },
  },
});
