import { defineConfig } from "@playwright/test";

const reuseExistingServer = process.env.REUSE_DEMO === "true";
const deployedDemo = process.env.DEMO_URL;

export default defineConfig({
  testDir: "./tests",
  workers: 1,
  timeout: 45_000,
  use: {
    baseURL: deployedDemo ?? "http://localhost:3000",
    launchOptions: {
      executablePath: process.env.CHROMIUM_PATH,
      args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
    },
  },
  webServer: deployedDemo
    ? undefined
    : [
        {
          command:
            "cd apps/api && DEMO_MODE=true WEB_ORIGIN=http://localhost:3000 API_PORT=3001 bun src/index.ts",
          url: "http://localhost:3001/health",
          reuseExistingServer,
        },
        {
          command: "cd apps/web && NEXT_PUBLIC_DEMO_MODE=true NEXT_PUBLIC_API_URL= bun run dev",
          url: "http://localhost:3000",
          reuseExistingServer,
        },
      ],
});
