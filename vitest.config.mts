import path from "node:path";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Agent worktrees live under .claude/worktrees/; never collect their tests.
    exclude: [...configDefaults.exclude, ".claude/**"],
  },
  resolve: {
    alias: {
      "server-only": path.resolve(import.meta.dirname, "src/test/empty.ts"),
      "next/headers": path.resolve(import.meta.dirname, "src/test/next-headers.ts"),
      "@": path.resolve(import.meta.dirname, "src"),
    },
  },
});
