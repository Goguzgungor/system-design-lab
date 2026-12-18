import os from "node:os";
import path from "node:path";

/**
 * Where the tests' data and CLI point unless a test sets its own: a throwaway folder under the OS temp
 * folder (one per test run and worker) and a CLI path where nothing exists. A test that sets no
 * `DATA_DIR` then never writes to the repo's `./data`, and one that sets no `CLAUDE_BIN` fails ("claude
 * CLI not found") instead of calling the real `claude`.
 */
export const SAFE_DATA_DIR = path.join(os.tmpdir(), `sdl-test-data-${process.pid}-${process.env.VITEST_POOL_ID ?? "0"}`);
export const SAFE_CLAUDE_BIN = path.join(os.tmpdir(), "sdl-test-no-such-claude");

/** Sets the safe defaults: by the setup file before any test module loads, and by teardowns instead of deleting the variables. */
export function restoreSafeEnv(): void {
  process.env.DATA_DIR = SAFE_DATA_DIR;
  process.env.CLAUDE_BIN = SAFE_CLAUDE_BIN;
}
