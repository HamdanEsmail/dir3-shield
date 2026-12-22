import { defineConfig } from "vitest/config";

export default defineConfig({
  // Some tests read megabytes, or thousands of random emails, and wait for each other on a busy machine.
  test: { include: ["test/**/*.test.ts"], passWithNoTests: true, testTimeout: 120_000 },
});
