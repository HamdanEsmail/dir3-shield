import { defineConfig, devices } from "@playwright/test";

// Playwright stops the web server after Ctrl-C, but not when a time limit ends the run with SIGTERM.
process.once("SIGTERM", () => process.kill(process.pid, "SIGINT"));

// tools/e2e.sh builds the app and starts its backend; this only serves the build.
const host = "127.0.0.1";
const port = 3292;

export default defineConfig({
  testDir: "e2e",
  forbidOnly: Boolean(process.env.CI),
  reporter: "list",
  use: { ...devices["Desktop Chrome"], baseURL: `http://${host}:${port}`, screenshot: "on" },
  webServer: {
    command: `npx next start --hostname ${host} --port ${port}`,
    url: `http://${host}:${port}`,
    reuseExistingServer: false,
  },
});
