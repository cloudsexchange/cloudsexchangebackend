import { defineConfig } from "vitest/config";
import path from "node:path";

/**
 * Root Vitest config so `npm test` from the repo root resolves the same
 * `@/` alias the web app uses and picks up tests in every workspace.
 */
export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "apps/web/src"),
    },
  },
  test: {
    environment: "node",
    include: [
      "packages/**/*.test.ts",
      "apps/web/src/**/*.test.ts",
      "apps/web/src/**/*.test.tsx",
      "services/**/*.test.ts",
      "services/**/*.test.mjs",
    ],
  },
});
