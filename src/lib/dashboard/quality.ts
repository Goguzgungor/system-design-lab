import type { Attempt, Verdict } from "@/lib/attempts/types";
import type { QuestionSummary } from "@/lib/content/load";
import { lastOutcome } from "@/lib/evaluation/stale";

/**
 * How well a question went, on top of "solved" (which only means a finished, non-empty attempt): the best
 * evaluation score and verdict over its attempts. Built from each attempt's latest successful outcome
 * (`lastOutcome`), so a re-run that is running or failed keeps the previous result.
 */
export interface QuestionQuality {
  bestScore: number;
  bestVerdict?: Verdict;
}

/** A score under this is worth another go, whatever the verdict says. */
export const REVISIT_BELOW_SCORE = 60;

const VERDICT_RANK: Record<Verdict, number> = { "strong-no-hire": 0, "no-hire": 1, hire: 2, "strong-hire": 3 };

/** Best evaluation of each question that has one. */
export function computeQuality(attempts: readonly Attempt[]): Record<string, QuestionQuality> {
  const quality: Record<string, QuestionQuality> = {};
  for (const a of attempts) {
    const outcome = lastOutcome(a.evaluation);
    if (!outcome) continue;
    const q = quality[a.slug];
    if (!q) {
      quality[a.slug] = { bestScore: outcome.score, ...(outcome.verdict && { bestVerdict: outcome.verdict }) };
      continue;
    }
    if (outcome.score > q.bestScore) q.bestScore = outcome.score;
    if (outcome.verdict && (!q.bestVerdict || VERDICT_RANK[outcome.verdict] > VERDICT_RANK[q.bestVerdict])) {
      q.bestVerdict = outcome.verdict;
    }
  }
  return quality;
}

/** Whether the best evaluation is below Hire or under the score bar. False without an evaluation. */
export function needsRevisit(quality: QuestionQuality | undefined): boolean {
  if (!quality) return false;
  const belowHire = quality.bestVerdict !== undefined && VERDICT_RANK[quality.bestVerdict] < VERDICT_RANK.hire;
  return belowHire || quality.bestScore < REVISIT_BELOW_SCORE;
}

export interface RevisitItem extends QuestionQuality {
  question: QuestionSummary;
}

/** Questions that need another go, lowest best score first (catalog order among equals). */
export function revisitList(
  questions: readonly QuestionSummary[],
  quality: Record<string, QuestionQuality>,
): RevisitItem[] {
  return questions
    .flatMap((question): RevisitItem[] => {
      const q = quality[question.slug];
      return q && needsRevisit(q) ? [{ question, ...q }] : [];
    })
    .sort((a, b) => a.bestScore - b.bestScore);
}
