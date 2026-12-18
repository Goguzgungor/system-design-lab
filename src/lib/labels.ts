import type { QuestionProgress } from "@/lib/attempts/store";
import type { Verdict } from "@/lib/attempts/types";
import type { Difficulty, QuestionCategory } from "@/lib/content/constants";

/** Display names derived from ids; the single place UI copy for these enums comes from. */

const ACRONYMS: Record<string, string> = { ai: "AI" };

function sentenceCase(id: string): string {
  const words = id.split("-");
  return words.map((w, i) => ACRONYMS[w] ?? (i === 0 ? w[0].toUpperCase() + w.slice(1) : w)).join(" ");
}

export function categoryLabel(category: QuestionCategory): string {
  return sentenceCase(category);
}

export function difficultyLabel(difficulty: Difficulty): string {
  return sentenceCase(difficulty);
}

export type QuestionStatus = QuestionProgress["status"];

export function statusLabel(status: QuestionStatus): string {
  return sentenceCase(status);
}

export function verdictLabel(verdict: Verdict): string {
  return sentenceCase(verdict);
}
