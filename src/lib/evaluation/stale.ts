import type { EvaluationSummary } from "@/lib/attempts/types";

/**
 * A "running" summary older than this belongs to a run that died with the server (the CLI itself times
 * out after 5 minutes): it reads as failed and can be retried. Shared by the runner and the pages.
 */
export const STALE_RUN_AFTER_MS = 10 * 60_000;
export const STALE_RUN_ERROR = "The evaluation did not finish (the server may have stopped). Try again.";

/** Still "running" 10 minutes after it started (or with an unreadable start time). */
export function isStaleRun(summary: EvaluationSummary, now: number): boolean {
  return summary.status === "running" && !(now - Date.parse(summary.startedAt) < STALE_RUN_AFTER_MS);
}
