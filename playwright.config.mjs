import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests/browser",
  testMatch: "**/*.spec.mjs",
  workers: 1,
  use: { baseURL: "http://127.0.0.1:18788", browserName: "chromium" },
  webServer: { command: "bun tests/browser/server.ts", url: "http://127.0.0.1:18788/healthz",
    reuseExistingServer: false, timeout: 30000 },
});
