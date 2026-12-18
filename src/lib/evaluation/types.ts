import type { EvaluationSummary, Verdict } from "@/lib/attempts/types";

/** The rubric's seven dimensions, each scored 1 (missing) to 4 (excellent). */
export const DIMENSIONS = [
  { id: "requirements", label: "Requirements & scope" },
  { id: "estimation", label: "Capacity estimation" },
  { id: "api-data-model", label: "API & data model" },
  { id: "architecture", label: "High-level architecture" },
  { id: "scalability", label: "Scalability & performance" },
  { id: "reliability", label: "Reliability & fault tolerance" },
  { id: "tradeoffs", label: "Trade-off reasoning" },
] as const;
export type DimensionId = (typeof DIMENSIONS)[number]["id"];

export const VERDICTS = ["strong-no-hire", "no-hire", "hire", "strong-hire"] as const satisfies readonly Verdict[];
export const KEY_POINT_STATUSES = ["covered", "partial", "missing"] as const;
export type KeyPointStatus = (typeof KEY_POINT_STATUSES)[number];
export const GAP_SEVERITIES = ["critical", "major", "minor"] as const;
export type GapSeverity = (typeof GAP_SEVERITIES)[number];

export type RubricScore = 1 | 2 | 3 | 4;

/** Language of the evaluator's free-text feedback. */
export const FEEDBACK_LANGUAGES = ["en", "tr"] as const;
export type FeedbackLanguage = (typeof FEEDBACK_LANGUAGES)[number];

/**
 * The candidate's own words (a short verbatim excerpt of their notes or diagram) that a judgement rests
 * on; empty when the evaluator searched the notes and diagram and found nothing. Absent in evaluations
 * saved before it was asked for.
 */
export type Evidence = string;
/**
 * Whether a non-empty evidence quote appears word for word in the candidate's notes or diagram; computed
 * in code, never by the model. Anything but true is shown as the evaluator's paraphrase.
 */
export type Verbatim = boolean;

export interface EvaluationResult {
  summary: string;
  verdict: Verdict;
  dimensions: { id: DimensionId; score: RubricScore; justification: string }[];
  keyPoints: { id: string; status: KeyPointStatus; reason: string; evidence?: Evidence; verbatim?: Verbatim }[];
  strengths: string[];
  /** What this interview expects at the question's level that is missing or wrong. */
  gaps: { title: string; detail: string; severity: GapSeverity; evidence?: Evidence; verbatim?: Verbatim }[];
  /**
   * Reference depth not expected in the interview's time at this level: for learning, never counted
   * against the candidate. Absent in evaluations saved before it was asked for.
   */
  beyondTheBar?: { title: string; detail: string }[];
  validAlternatives: { title: string; detail: string }[];
  followUpQuestions: string[];
  /** 0–100, computed in code from the dimension scores and key-point coverage, not by the model. */
  score: number;
  model: string;
  sessionId: string;
  createdAt: string;
  durationMs: number;
}

/** What the model fills in: the result without the fields computed or recorded in code. */
export type EvaluationOutput = Omit<EvaluationResult, "score" | "model" | "sessionId" | "createdAt" | "durationMs">;

export interface FollowUpGrade {
  score: RubricScore;
  feedback: string;
  idealAnswer: string;
}

export interface FollowUp {
  index: number;
  question: string;
  answer?: string;
  grade?: FollowUpGrade;
  answeredAt?: string;
}

/**
 * What `GET …/evaluation` returns: the latest run's summary (the authority on its status) and the latest
 * successful result, which belongs to an earlier run while the latest is running or has failed.
 */
export interface EvaluationState {
  summary: EvaluationSummary | null;
  result?: EvaluationResult;
}

export interface EvaluatorStatus {
  available: boolean;
  version?: string;
  error?: string;
}
