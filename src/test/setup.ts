import fs from "node:fs/promises";
import { afterAll } from "vitest";
import { SAFE_DATA_DIR, restoreSafeEnv } from "./safe-env";

// Runs before every test file, ahead of its modules (vitest `setupFiles`).
restoreSafeEnv();

// Whatever a test wrote there without meaning to goes away with its file.
afterAll(() => fs.rm(SAFE_DATA_DIR, { recursive: true, force: true }));
