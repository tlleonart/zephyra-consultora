/// <reference types="vitest" />
import { defineConfig } from "vitest/config";
import path from "node:path";

// Mirrors apps/academia's config, including the JSX runtime override: tsconfig
// says `jsx: preserve`, and esbuild's classic default needs `React` in scope,
// which the components rendered in the suites and @zephyra/ui do not import.
// `environment: "node"` for the same reason as the sibling apps —
// jsdom is deliberately NOT a dependency of this workspace, so the
// `// @vitest-environment jsdom` pragma would fail at collection.
//
// Added at M4 (T-be-010): the workspace already declared
// `"test": "vitest run --passWithNoTests"` and carried vitest as a devDependency,
// but had no config and no suites, so boundaries §5 row 1 (www generates no app
// URLs) had nowhere to live. No new dependency was needed.
export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  esbuild: {
    jsx: "automatic",
  },
  test: {
    include: ["tests/unit/**/*.test.ts", "tests/unit/**/*.test.tsx"],
    globals: true,
    environment: "node",
  },
});
