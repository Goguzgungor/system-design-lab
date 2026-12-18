import path from "node:path";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Agent worktrees live under .claude/worktrees/; never collect their tests.
    exclude: [...configDefaults.exclude, ".claude/**"],
    // Evaluation tests spawn a fake CLI process and wait up to 10 s for it (vi.waitFor); under a
    // loaded machine the 5 s default test timeout cut them off before their own wait expired.
    testTimeout: 20_000,
  },
  resolve: {
    alias: {
      "server-only": path.resolve(import.meta.dirname, "src/test/empty.ts"),
      "next/headers": path.resolve(import.meta.dirname, "src/test/next-headers.ts"),
      "@": path.resolve(import.meta.dirname, "src"),
    },
  },
});
