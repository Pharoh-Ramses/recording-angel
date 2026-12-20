import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  testMatch: "*.e2e.ts",
  workers: 1,
  timeout: 60000,
  use: {
    baseURL: "http://localhost:8086",
    viewport: { width: 390, height: 844 },
    launchOptions: { executablePath: process.env.CHROMIUM_PATH },
  },
  webServer: {
    command: "bun run demo --localhost",
    url: "http://localhost:8086",
    reuseExistingServer: process.env.REUSE_MOBILE_DEMO === "true",
    env: { CI: "1" },
  },
});
