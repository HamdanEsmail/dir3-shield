import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    passWithNoTests: true,
    // Several suites run side by side, and then a test may have to wait for the machine.
    testTimeout: 120_000,
    projects: [
      {
        extends: true,
        test: { name: "convex", include: ["convex/**/*.test.ts"], environment: "edge-runtime" },
      },
      {
        extends: true,
        test: { name: "src", include: ["src/**/*.test.ts"], environment: "node" },
      },
    ],
  },
});
