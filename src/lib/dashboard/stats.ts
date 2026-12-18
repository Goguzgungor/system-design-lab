import { computeProgress } from "@/lib/attempts/progress";
import type { Attempt, EvaluationOutcome } from "@/lib/attempts/types";
import { DIFFICULTIES, QUESTION_CATEGORIES, type Difficulty, type QuestionCategory } from "@/lib/content/constants";
import type { QuestionSummary } from "@/lib/content/load";
import { computeQuality, type QuestionQuality } from "@/lib/dashboard/quality";
import { lastOutcome } from "@/lib/evaluation/stale";
import type { QuestionStatus } from "@/lib/labels";

export interface QuestionStatusItem {
  slug: string;
  title: string;
  status: QuestionStatus;
  openAttempts: number;
  /** Best evaluation; absent without one. */
  quality?: QuestionQuality;
}

export interface ProgressGroup<K extends string> {
  key: K;
  solved: number;
  total: number;
  /** In catalog order. */
  questions: QuestionStatusItem[];
}

export interface AttemptWithQuestion {
  attempt: Attempt;
  question: QuestionSummary;
}

/** An attempt with its latest successful evaluation (see `lastOutcome`). */
export interface EvaluatedAttempt extends AttemptWithQuestion {
  outcome: EvaluationOutcome;
}

export interface DashboardStats {
  total: number;
  solved: number;
  /** Questions with at least one open attempt, solved or not (what the "open" filter shows). */
  openQuestions: number;
  attempts: number;
  finishedAttempts: number;
  /**
   * Mean score over each attempt's latest successful evaluation (a re-run that is running or failed
   * keeps the earlier score); null when there are none.
   */
  averageScore: number | null;
  evaluated: number;
  byDifficulty: ProgressGroup<Difficulty>[];
  byCategory: ProgressGroup<QuestionCategory>[];
  /** The most recently touched in-progress attempt. */
  continueAttempt: AttemptWithQuestion | null;
  /** In-progress attempts across all questions. */
  openAttempts: number;
  /** First question in catalog order that has never been attempted. */
  upNext: QuestionSummary | null;
  /** Best evaluation of every question that has one. */
  quality: Record<string, QuestionQuality>;
  /** Latest five successful evaluations, newest first. */
  recentEvaluations: EvaluatedAttempt[];
}

const RECENT_EVALUATIONS = 5;

function groupBy<K extends string>(
  keys: readonly K[],
  questions: QuestionSummary[],
  keyOf: (q: QuestionSummary) => K,
  itemOf: (q: QuestionSummary) => QuestionStatusItem,
): ProgressGroup<K>[] {
  return keys
    .map((key) => {
      const items = questions.filter((q) => keyOf(q) === key).map(itemOf);
      return {
        key,
        solved: items.filter((i) => i.status === "solved").length,
        total: items.length,
        questions: items,
      };
    })
    .filter((g) => g.total > 0);
}

/**
 * Everything the dashboard shows, from the catalog (in catalog order) and all attempts. Per-question
 * progress is derived from the same attempts, so the numbers can't disagree. Attempts for questions no
 * longer in the catalog are ignored.
 */
export function computeDashboardStats(questions: QuestionSummary[], allAttempts: Attempt[]): DashboardStats {
  const bySlug = new Map(questions.map((q) => [q.slug, q]));
  const attempts = allAttempts.filter((a) => bySlug.has(a.slug));
  const progress = computeProgress(attempts);
  const quality = computeQuality(attempts);
  const statusOf = (slug: string): QuestionStatus => progress[slug]?.status ?? "not-started";
  const openOf = (slug: string): number => progress[slug]?.openAttempts ?? 0;
  const itemOf = (q: QuestionSummary): QuestionStatusItem => ({
    slug: q.slug,
    title: q.title,
    status: statusOf(q.slug),
    openAttempts: openOf(q.slug),
    ...(quality[q.slug] && { quality: quality[q.slug] }),
  });
  const withQuestion = (attempt: Attempt): AttemptWithQuestion => ({ attempt, question: bySlug.get(attempt.slug)! });

  // Each attempt's latest successful evaluation, also while a re-run runs or after it failed.
  const evaluated = attempts.flatMap((attempt): EvaluatedAttempt[] => {
    const outcome = lastOutcome(attempt.evaluation);
    return outcome ? [{ ...withQuestion(attempt), outcome }] : [];
  });
  const scores = evaluated.map((e) => e.outcome.score);

  const open = attempts
    .filter((a) => a.status === "in-progress")
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  return {
    total: questions.length,
    solved: questions.filter((q) => statusOf(q.slug) === "solved").length,
    openQuestions: questions.filter((q) => openOf(q.slug) > 0).length,
    attempts: attempts.length,
    finishedAttempts: attempts.filter((a) => a.status === "finished").length,
    averageScore: scores.length ? scores.reduce((sum, s) => sum + s, 0) / scores.length : null,
    evaluated: scores.length,
    byDifficulty: groupBy(DIFFICULTIES, questions, (q) => q.difficulty, itemOf),
    byCategory: groupBy(QUESTION_CATEGORIES, questions, (q) => q.category, itemOf),
    continueAttempt: open[0] ? withQuestion(open[0]) : null,
    openAttempts: open.length,
    upNext: questions.find((q) => statusOf(q.slug) === "not-started") ?? null,
    quality,
    recentEvaluations: evaluated
      .sort((a, b) => b.outcome.finishedAt.localeCompare(a.outcome.finishedAt))
      .slice(0, RECENT_EVALUATIONS),
  };
}
