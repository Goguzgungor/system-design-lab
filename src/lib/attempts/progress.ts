import type { Attempt } from "./types";

export type QuestionProgress = {
  slug: string;
  status: "not-started" | "in-progress" | "solved";
  attempts: number;
  /** Attempts not finished yet. A solved question can still have some (practising it again). */
  openAttempts: number;
  bestScore?: number;
  lastActivity?: string;
};

/**
 * Per-question progress from a list of attempts, so callers that already hold the attempts don't read them
 * again. Only questions with at least one attempt appear; solved = any finished attempt.
 */
export function computeProgress(attempts: readonly Attempt[]): Record<string, QuestionProgress> {
  const progress: Record<string, QuestionProgress> = {};
  for (const a of attempts) {
    const p = (progress[a.slug] ??= { slug: a.slug, status: "in-progress", attempts: 0, openAttempts: 0 });
    p.attempts += 1;
    if (a.status === "finished") p.status = "solved";
    else p.openAttempts += 1;
    const score = a.evaluation?.score;
    if (score !== undefined && (p.bestScore === undefined || score > p.bestScore)) p.bestScore = score;
    if (!p.lastActivity || a.updatedAt > p.lastActivity) p.lastActivity = a.updatedAt;
  }
  return progress;
}
