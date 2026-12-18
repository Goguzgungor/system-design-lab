import "server-only";
import { randomUUID } from "node:crypto";
import { claudeTimeoutMs } from "./claude-cli";
import type { RunContext } from "./stale";

// One id per server process, on globalThis so every route bundle and dev hot reload share it. A new
// process (a restart, or `next dev` restarting its own server) gets a new one.
const g = globalThis as typeof globalThis & { __sdlBootId?: string };
const bootId = (g.__sdlBootId ??= randomUUID());

/** What this server process knows about evaluation runs, for `settledSummary` and `deadRunError`. */
export function runContext(now: number = Date.now()): RunContext {
  return { bootId, now, timeoutMs: claudeTimeoutMs() };
}
