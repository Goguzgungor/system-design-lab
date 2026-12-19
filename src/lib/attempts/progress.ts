import { lastOutcome } from "@/lib/evaluation/stale";
import type { Attempt } from "./types";

export type QuestionProgress = {
  slug: string;
  /**
   * "solved": at least one finished attempt that isn't empty (something drawn, a note written or a
   * message typed to the interviewer);
   * "in-progress" (shown as "Attempted"): attempts, but none of those; "not-started": no attempts.
   * The score is separate: evaluating an attempt is optional.
   */
  status: "not-started" | "in-progress" | "solved";
  attempts: number;
  /** Attempts finished, empty ones too. */
  finished: number;
  /** Attempts not finished yet. A solved question can still have some (practising it again). */
  openAttempts: number;
  /** Best score of the attempts' latest successful evaluations (kept while a re-run runs or after it failed). */
  bestScore?: number;
  lastActivity?: string;
};

/** A finished attempt with something in it: what makes a question solved. */
export function countsAsSolved(attempt: Pick<Attempt, "status" | "finishedEmpty">): boolean {
  return attempt.status === "finished" && attempt.finishedEmpty !== true;
}

/**
 * Per-question progress from a list of attempts, so callers that already hold the attempts don't read them
 * again. Only questions with at least one attempt appear.
 */
export function computeProgress(attempts: readonly Attempt[]): Record<string, QuestionProgress> {
  const progress: Record<string, QuestionProgress> = {};
  for (const a of attempts) {
    const p = (progress[a.slug] ??= { slug: a.slug, status: "in-progress", attempts: 0, finished: 0, openAttempts: 0 });
    p.attempts += 1;
    if (countsAsSolved(a)) p.status = "solved";
    if (a.status === "finished") p.finished += 1;
    else p.openAttempts += 1;
    const score = lastOutcome(a.evaluation)?.score;
    if (score !== undefined && (p.bestScore === undefined || score > p.bestScore)) p.bestScore = score;
    if (!p.lastActivity || a.updatedAt > p.lastActivity) p.lastActivity = a.updatedAt;
  }
  return progress;
}
