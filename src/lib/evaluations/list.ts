import type { Attempt, EvaluationSummary } from "@/lib/attempts/types";
import type { QuestionSummary } from "@/lib/content/load";
import { STALE_RUN_ERROR, isStaleRun } from "@/lib/evaluation/stale";

export interface EvaluationRow {
  slug: string;
  attemptId: string;
  questionTitle: string;
  /** 1 = the first attempt ever made on the question (as on its review page). */
  attemptNumber: number;
  evaluation: EvaluationSummary;
  /** When the evaluation finished, or started if it hasn't. */
  date: string;
}

const oldestFirst = (a: Attempt, b: Attempt) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);

/**
 * Every attempt with an evaluation (done, running or failed), newest evaluation first. A run that died
 * with the server (still "running" after 10 minutes) is listed as failed, as on its review page.
 * Attempts of questions no longer in the catalog are left out.
 */
export function listEvaluations(
  questions: readonly Pick<QuestionSummary, "slug" | "title">[],
  attempts: readonly Attempt[],
  now: number,
): EvaluationRow[] {
  const titles = new Map(questions.map((q) => [q.slug, q.title]));
  const bySlug = new Map<string, Attempt[]>();
  for (const a of attempts) {
    if (titles.has(a.slug)) bySlug.set(a.slug, [...(bySlug.get(a.slug) ?? []), a]);
  }

  const rows: EvaluationRow[] = [];
  for (const [slug, list] of bySlug) {
    list.sort(oldestFirst).forEach((a, i) => {
      if (!a.evaluation) return;
      const evaluation: EvaluationSummary = isStaleRun(a.evaluation, now)
        ? { status: "error", startedAt: a.evaluation.startedAt, error: STALE_RUN_ERROR }
        : a.evaluation;
      rows.push({
        slug,
        attemptId: a.id,
        questionTitle: titles.get(slug)!,
        attemptNumber: i + 1,
        evaluation,
        date: evaluation.finishedAt ?? evaluation.startedAt,
      });
    });
  }
  return rows.sort((a, b) => b.date.localeCompare(a.date) || b.attemptId.localeCompare(a.attemptId));
}
