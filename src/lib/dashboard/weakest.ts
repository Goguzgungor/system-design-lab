import type { Attempt } from "@/lib/attempts/types";
import { DIMENSIONS, type DimensionId, type EvaluationResult } from "@/lib/evaluation/types";
import { lastOutcome } from "@/lib/evaluation/stale";

export interface WeakArea {
  id: DimensionId;
  label: string;
  /** Mean rubric score, 1 to 4. */
  average: number;
  /** How many evaluations the average is over. */
  count: number;
}

export const WEAKEST_AREAS_SHOWN = 3;

/**
 * The attempt per question whose latest successful evaluation is the most recent (a re-run that is
 * running or failed counts by its previous outcome, as everywhere else).
 */
export function latestEvaluatedAttempts(attempts: readonly Attempt[]): { slug: string; id: string }[] {
  const latest = new Map<string, { id: string; at: string }>();
  for (const a of attempts) {
    const outcome = lastOutcome(a.evaluation);
    if (!outcome) continue;
    const current = latest.get(a.slug);
    if (!current || outcome.finishedAt > current.at) latest.set(a.slug, { id: a.id, at: outcome.finishedAt });
  }
  return [...latest].map(([slug, { id }]) => ({ slug, id }));
}

/**
 * The rubric dimensions with the lowest average score over `evaluations`, weakest first (rubric order among
 * equals). Dimensions no evaluation scored are left out; empty without evaluations.
 */
export function weakestAreas(
  evaluations: readonly Pick<EvaluationResult, "dimensions">[],
  limit: number = WEAKEST_AREAS_SHOWN,
): WeakArea[] {
  const areas = DIMENSIONS.flatMap(({ id, label }): WeakArea[] => {
    const scores = evaluations.flatMap((e) => e.dimensions.filter((d) => d.id === id).map((d) => d.score));
    if (scores.length === 0) return [];
    return [{ id, label, average: scores.reduce((sum, s) => sum + s, 0) / scores.length, count: scores.length }];
  });
  return areas.sort((a, b) => a.average - b.average).slice(0, limit);
}
