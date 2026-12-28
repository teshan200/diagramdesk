import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/**/*.test.ts", "apps/**/*.test.ts"],
    // Some tests draw dozens of sheets. The renderer stops a stuck drawing much sooner.
    testTimeout: 60_000,
  },
});
