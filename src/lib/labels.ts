import type { QuestionProgress } from "@/lib/attempts/progress";
import type { Verdict } from "@/lib/attempts/types";
import type { ComponentCategory, Difficulty, QuestionCategory } from "@/lib/content/constants";
import type { KeyPoint } from "@/lib/content/schema";
import type { FeedbackLanguage, GapSeverity, KeyPointStatus, RubricScore } from "@/lib/evaluation/types";

/** Display names derived from ids; the single place UI copy for these enums comes from. */

const ACRONYMS: Record<string, string> = { ai: "AI" };

function sentenceCase(id: string): string {
  const words = id.split("-");
  return words.map((w, i) => ACRONYMS[w] ?? (i === 0 ? w[0].toUpperCase() + w.slice(1) : w)).join(" ");
}

export function categoryLabel(category: QuestionCategory): string {
  return sentenceCase(category);
}

export function componentCategoryLabel(category: ComponentCategory): string {
  return sentenceCase(category);
}

export function difficultyLabel(difficulty: Difficulty): string {
  return sentenceCase(difficulty);
}

export type QuestionStatus = QuestionProgress["status"];

export function statusLabel(status: QuestionStatus): string {
  return sentenceCase(status);
}

/** Options of the question status filter: a status, or "open" (has an open attempt, solved or not). */
export function statusFilterLabel(filter: QuestionStatus | "open"): string {
  return filter === "open" ? "Has open attempt" : statusLabel(filter);
}

/**
 * "N open" beside a status when the status alone hides open work: a solved question being practised again,
 * or an in-progress question with more than one attempt going. Otherwise null.
 */
export function openAttemptsNote(status: QuestionStatus, openAttempts: number): string | null {
  const hidden = status === "solved" ? openAttempts > 0 : status === "in-progress" && openAttempts > 1;
  return hidden ? `${openAttempts} open` : null;
}

export function verdictLabel(verdict: Verdict): string {
  return sentenceCase(verdict);
}

const WEIGHT_LABELS: Record<KeyPoint["weight"], string> = { 3: "Essential", 2: "Expected", 1: "Nice to have" };

/** How much a key point matters (its weight, 3 to 1). */
export function keyPointWeightLabel(weight: KeyPoint["weight"]): string {
  return WEIGHT_LABELS[weight];
}

const RUBRIC_SCORE_LABELS: Record<RubricScore, string> = { 1: "Missing", 2: "Weak", 3: "Solid", 4: "Excellent" };

/** A rubric dimension's score, 1 to 4. */
export function rubricScoreLabel(score: RubricScore): string {
  return RUBRIC_SCORE_LABELS[score];
}

/** A follow-up answer's grade, 1 to 4 (1 also covers a wrong answer). */
export function followUpGradeLabel(score: RubricScore): string {
  return score === 1 ? "Missing or wrong" : RUBRIC_SCORE_LABELS[score];
}

/** The evaluator's assessment of a key point. */
export function keyPointStatusLabel(status: KeyPointStatus): string {
  return sentenceCase(status);
}

export function gapSeverityLabel(severity: GapSeverity): string {
  return sentenceCase(severity);
}

const FEEDBACK_LANGUAGE_LABELS: Record<FeedbackLanguage, string> = { en: "English", tr: "Türkçe" };

/** A feedback language by its own name. */
export function feedbackLanguageLabel(language: FeedbackLanguage): string {
  return FEEDBACK_LANGUAGE_LABELS[language];
}
