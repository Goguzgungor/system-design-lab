import type { EvaluationSummary } from "@/lib/attempts/types";
import {
  DIMENSIONS,
  GAP_SEVERITIES,
  KEY_POINT_STATUSES,
  type DimensionId,
  type EvaluationResult,
  type EvaluationState,
  type GapSeverity,
  type KeyPointStatus,
  type RubricScore,
} from "./types";

/** How the review page shows an attempt's evaluation (browser-safe helpers). */

/** How often the page asks for the status of a running evaluation. */
export const POLL_INTERVAL_MS = 2000;
/** A run still going after this long probably died with a server restart (it times out after 5 minutes). */
export const TAKING_LONG_AFTER_SECONDS = 5 * 60;
/** A "running" summary older than this belongs to a run that died: it reads as failed and can be retried. */
export const STALE_RUN_AFTER_MS = 10 * 60_000;
export const STALE_RUN_ERROR = "The evaluation did not finish (the server may have stopped). Try again.";

/** Still "running" 10 minutes after it started (or with an unreadable start time). */
export function isStaleRun(summary: EvaluationSummary, now: number): boolean {
  return summary.status === "running" && !(now - Date.parse(summary.startedAt) < STALE_RUN_AFTER_MS);
}

export type EvaluationPhase = "never" | "running" | "error" | "done";

export interface EvaluationView {
  phase: EvaluationPhase;
  summary: EvaluationSummary | null;
  /** The latest run's result: only when that run is done (and its file could be read). */
  current?: EvaluationResult;
  /** A result left from an earlier run while the latest is running or failed; never to be shown as current. */
  previous?: EvaluationResult;
}

/** The latest summary's status decides what is shown; a result only counts as current once that run is done. */
export function evaluationView({ summary, result }: EvaluationState): EvaluationView {
  if (!summary) return { phase: "never", summary: null };
  if (summary.status === "done") return result ? { phase: "done", summary, current: result } : { phase: "done", summary };
  const phase = summary.status;
  return result ? { phase, summary, previous: result } : { phase, summary };
}

/** Critical first, then major, then minor; the evaluator's order within a severity. */
export function sortGapsBySeverity<T extends { severity: GapSeverity }>(gaps: readonly T[]): T[] {
  return [...gaps].sort((a, b) => GAP_SEVERITIES.indexOf(a.severity) - GAP_SEVERITIES.indexOf(b.severity));
}

/** Whole seconds from `startedAt` to `now`; 0 for a start in the future or an unreadable date. */
export function elapsedSeconds(startedAt: string, now: number): number {
  const start = Date.parse(startedAt);
  if (Number.isNaN(start)) return 0;
  return Math.max(0, Math.floor((now - start) / 1000));
}

export function isTakingLong(seconds: number): boolean {
  return seconds >= TAKING_LONG_AFTER_SECONDS;
}

export interface DimensionRow {
  id: DimensionId;
  label: string;
  score: RubricScore;
  justification: string;
}

/** The scored dimensions in rubric order, with their labels. */
export function dimensionRows({ dimensions }: Pick<EvaluationResult, "dimensions">): DimensionRow[] {
  return DIMENSIONS.flatMap(({ id, label }) => {
    const scored = dimensions.find((d) => d.id === id);
    return scored ? [{ id, label, score: scored.score, justification: scored.justification }] : [];
  });
}

export function keyPointCoverage(statuses: readonly KeyPointStatus[]): Record<KeyPointStatus, number> {
  const counts = Object.fromEntries(KEY_POINT_STATUSES.map((s) => [s, 0])) as Record<KeyPointStatus, number>;
  for (const s of statuses) counts[s] += 1;
  return counts;
}

/** Model aliases offered in Settings. */
export const EVALUATOR_MODELS = ["opus", "sonnet", "fable"] as const;

/** The offered models, plus the current one when it is something else (set by hand in settings.json). */
export function evaluatorModelOptions(current: string): string[] {
  const offered: readonly string[] = EVALUATOR_MODELS;
  return offered.includes(current) ? [...offered] : [...offered, current];
}
