import fs from "node:fs/promises";
import os from "node:os";
import { expect, it } from "vitest";
import { checkClaude } from "@/lib/evaluation/claude-cli";
import { SAFE_CLAUDE_BIN, SAFE_DATA_DIR } from "./safe-env";

// Read as this module loads: what every test file starts with (src/test/setup.ts).
const atLoad = { dataDir: process.env.DATA_DIR, bin: process.env.CLAUDE_BIN };

it("starts every test file with a throwaway DATA_DIR and a CLAUDE_BIN where nothing exists", async () => {
  expect(atLoad).toEqual({ dataDir: SAFE_DATA_DIR, bin: SAFE_CLAUDE_BIN });
  expect(SAFE_DATA_DIR.startsWith(os.tmpdir())).toBe(true);
  await expect(fs.access(SAFE_CLAUDE_BIN)).rejects.toMatchObject({ code: "ENOENT" });
  // The configured CLI (no `bin`): not the real `claude`.
  expect(await checkClaude()).toEqual({
    available: false,
    error: `claude CLI not found (tried "${SAFE_CLAUDE_BIN}")`,
  });
});
