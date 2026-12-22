import { type PlaywrightTestConfig, defineConfig, devices } from "@playwright/test";

import { ports } from "./e2e/ports.ts";

// Playwright stops the web server after Ctrl-C, but not when a time limit ends the run with SIGTERM.
process.once("SIGTERM", () => process.kill(process.pid, "SIGINT"));

// tools/e2e.sh builds the app and starts its backend; this only serves the build.
const host = "127.0.0.1";
const port = ports.site;
const site = process.env.DIR3_SITE;

/** The groups that tools/e2e.sh runs one after the other, because each needs other settings on the server. */
const local: PlaywrightTestConfig = {
  webServer: {
    command: `npx next start --hostname ${host} --port ${port}`,
    url: `http://${host}:${port}`,
    reuseExistingServer: false,
  },
  projects: [
    {
      name: "scene",
      testMatch: /scene-\d\.spec\.ts$/,
      timeout: 120_000,
      // The scene takes its time between two steps.
      expect: { timeout: 15_000 },
      use: { viewport: { width: 1440, height: 900 }, video: { mode: "on", size: { width: 1440, height: 900 } } },
    },
    { name: "pages", testIgnore: /(scene-\d|try-it|live)\.spec\.ts$/ },
    { name: "try-it", testMatch: "try-it.spec.ts" },
  ],
};

/** The deployed site: DIR3_SITE=https://… npx playwright test */
const live: PlaywrightTestConfig = {
  projects: [{ name: "live", testMatch: "live.spec.ts", timeout: 180_000, expect: { timeout: 30_000 } }],
};

const { projects = [], ...rest } = site ? live : local;

export default defineConfig({
  testDir: "e2e",
  forbidOnly: Boolean(process.env.CI),
  reporter: "list",
  use: { ...devices["Desktop Chrome"], baseURL: site ?? `http://${host}:${port}`, screenshot: "on" },
  ...rest,
  // Every run empties its folder first, so each group has its own.
  projects: projects.map((project) => ({ outputDir: `test-results/${project.name}`, ...project })),
});
