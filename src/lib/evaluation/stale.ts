import type { EvaluationOutcome, EvaluationSummary } from "@/lib/attempts/types";
import type { FollowUp } from "./types";

/**
 * Whether a "running" evaluation can still finish, and what an evaluation last scored. Browser-safe and
 * pure: the server passes in what it knows (see run-context.ts).
 */

/** What the server knows about runs: its own process id, the time, and the CLI's timeout. */
export interface RunContext {
  /** Id of this server process; a run started by another one died with it. */
  bootId: string;
  now: number;
  /** The CLI's timeout (`CLAUDE_TIMEOUT_MS`): a run of this process ends by then, one way or another. */
  timeoutMs: number;
}

/** Time past the CLI's timeout for the runner to record the outcome (killing the CLI, writing files). */
export const STALE_RUN_GRACE_MS = 60_000;
export const DEAD_RUN_ERROR = "The server restarted during this evaluation. Try again.";
export const STALE_RUN_ERROR = "The evaluation did not finish (the server may have stopped). Try again.";

/**
 * Why a "running" summary can no longer finish: another server process started it (it died with that
 * process: `next dev` restarts its own server), or it is older than the CLI's timeout plus a grace.
 * Null for a run that may still finish, and for any summary that isn't running.
 */
export function deadRunError(summary: EvaluationSummary, { bootId, now, timeoutMs }: RunContext): string | null {
  if (summary.status !== "running") return null;
  if (summary.bootId !== bootId) return DEAD_RUN_ERROR;
  return now - Date.parse(summary.startedAt) < timeoutMs + STALE_RUN_GRACE_MS ? null : STALE_RUN_ERROR;
}

/** The summary as the pages show it: a run that can no longer finish reads as failed (with its last outcome). */
export function settledSummary(summary: EvaluationSummary, ctx: RunContext): EvaluationSummary {
  const error = deadRunError(summary, ctx);
  return error ? failedRun(summary, error) : summary;
}

export const DEAD_GRADING_ERROR = "The server restarted while your answer was being graded. Try again.";
export const STALE_GRADING_ERROR = "The grading did not finish (the server may have stopped). Try again.";

/**
 * A follow-up as the page shows it: a grading recorded as running reads as failed once no job of this
 * server process is grading it (`hasJob`), as a running evaluation does in `getEvaluationState`.
 * Another process started it (it died with that process), or this one could not record its end.
 */
export function settledGrading(followUp: FollowUp, { hasJob, bootId }: { hasJob: boolean; bootId: string }): FollowUp {
  const { grading } = followUp;
  // No time cutoff while a job exists: its CLI run always settles (SIGTERM at the timeout, SIGKILL 5 s later; see `exec`).
  if (grading?.status !== "running" || hasJob) return followUp;
  const error = grading.bootId === bootId ? STALE_GRADING_ERROR : DEAD_GRADING_ERROR;
  return { ...followUp, grading: { ...grading, status: "error", error } };
}

/** A running summary recorded as failed with `error`. */
export function failedRun(summary: EvaluationSummary, error: string): EvaluationSummary {
  return { ...summary, status: "error", error };
}

/**
 * The latest successful run's outcome: the summary itself once its run is done, otherwise the one it
 * carries from before (a re-run that is running or failed keeps the earlier score visible).
 */
export function lastOutcome(summary: EvaluationSummary | undefined): EvaluationOutcome | undefined {
  if (summary?.status !== "done") return summary?.last;
  const { score, verdict, model, finishedAt, startedAt } = summary;
  if (score === undefined) return undefined;
  return { score, ...(verdict && { verdict }), ...(model && { model }), finishedAt: finishedAt ?? startedAt };
}
