import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "tests",
  fullyParallel: true,
  workers: 4,
  // Some tests open three browsers, which takes a slow computer a while. Each check in them keeps its own short limit.
  timeout: 45_000,
  use: {
    baseURL: "http://localhost:4173",
    // Windows ships with Edge, so local runs need no separate browser download.
    channel: process.platform === "win32" && !process.env.CI ? "msedge" : undefined,
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "desktop", use: { viewport: { width: 1440, height: 900 } }, testIgnore: /phone/ },
    { name: "phone", use: { ...devices["Pixel 7"] }, testMatch: /phone/ },
  ],
  webServer: {
    command: "npm run build && node tests/server.ts",
    port: 4173,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
