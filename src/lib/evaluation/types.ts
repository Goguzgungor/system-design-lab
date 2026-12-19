import type { EvaluationSummary, Verdict } from "@/lib/attempts/types";
import type { Thread } from "@/lib/interview/types";

/**
 * The rubric's seven dimensions, each scored 1 (missing) to 4 (excellent). `bar` is what the dimension
 * asks of any design, apart from the question's key points: the bar for interview craft. A shortcoming
 * neither it nor a key point asks for is depth beyond the bar.
 */
export const DIMENSIONS = [
  {
    id: "requirements",
    label: "Requirements & scope",
    bar: "States the functional requirements and the non-functional ones that shape the design (scale, latency, consistency, availability), scopes out what is not covered, and asks clarifying questions where the answer changes the design.",
  },
  {
    id: "estimation",
    label: "Capacity estimation",
    bar: "Rough numbers for the load that drives the design (requests per second, storage, connections, or bandwidth where it dominates), used to make or justify a choice. Order of magnitude is enough; sizing individual components (cache or cluster sizes, shard or node counts) or a full bandwidth breakdown is beyond the bar unless a key point asks for it.",
  },
  {
    id: "api-data-model",
    label: "API & data model",
    bar: "The main API operations and the core data model, with keys that serve the main access patterns. Any API style or naming that serves the same purpose is as good as the reference's.",
  },
  {
    id: "architecture",
    label: "High-level architecture",
    bar: "Components and data flow that meet the functional requirements end to end, each component's role clear.",
  },
  {
    id: "scalability",
    label: "Scalability & performance",
    bar: "How the parts that carry the load scale out (partitioning, caching, replication, asynchronous work) and how hot spots are avoided.",
  },
  {
    id: "reliability",
    label: "Reliability & fault tolerance",
    bar: "What happens when a component fails or a request is retried: acknowledged data is not lost, failures are recovered from, and retries are safe where it matters.",
  },
  {
    id: "tradeoffs",
    label: "Trade-off reasoning",
    bar: "The main choices explained against at least one alternative, with what each costs.",
  },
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
 * Whether a non-empty evidence quote appears word for word in the candidate's notes or diagram, or in one
 * of their interview messages; computed in code, never by the model. Anything but true is shown as the
 * evaluator's paraphrase.
 */
export type Verbatim = boolean;
/**
 * Where a verbatim quote was found, computed with `Verbatim`: in the notes or diagram ("written", shown as
 * "You wrote:"), or only in one of the candidate's interview messages ("said", shown as "You said:").
 */
export const QUOTE_SOURCES = ["written", "said"] as const;
export type QuoteSource = (typeof QUOTE_SOURCES)[number];

/** What a gap is tied to when no key point asks for it: interview craft a rubric dimension's `bar` names. */
export const GENERAL_GAP = "general";

/**
 * Something that held a dimension's score down, and what backs it: a key point id or the title of one of
 * the evaluation's gaps. Shortcomings with no such backing are dropped in code (`backShortcomings`).
 */
export interface Shortcoming {
  what: string;
  /** A key point id or a gap title, as matched in code. */
  basis: string;
  /** "Key point: <title>" or "Gap: <title>", computed in code when the backing is checked. */
  basisLabel?: string;
}

export interface EvaluationResult {
  summary: string;
  verdict: Verdict;
  /** `shortcomings` is absent in evaluations saved before it was asked for. */
  dimensions: { id: DimensionId; score: RubricScore; justification: string; shortcomings?: Shortcoming[] }[];
  /**
   * `quotedFrom` is there only with `verbatim: true`, and absent in evaluations saved before it was recorded.
   * `prompted`: the candidate addressed the point only after the interviewer named it (`PROMPTED_RULES`),
   * shown as "after a prompt"; never true beside `missing`. Asked for only when there was an interview, so
   * absent without one and in evaluations saved before it was asked for.
   */
  keyPoints: {
    id: string;
    status: KeyPointStatus;
    prompted?: boolean;
    reason: string;
    evidence?: Evidence;
    verbatim?: Verbatim;
    quotedFrom?: QuoteSource;
  }[];
  strengths: string[];
  /**
   * What this interview expects at the question's level that is missing or wrong. `keyPoint` ties it to the
   * key point that asks for it, or to `GENERAL_GAP`; absent in evaluations saved before it was asked for.
   */
  gaps: {
    keyPoint?: string;
    title: string;
    detail: string;
    severity: GapSeverity;
    evidence?: Evidence;
    verbatim?: Verbatim;
    quotedFrom?: QuoteSource;
  }[];
  /**
   * Conversation threads that couldn't be read when grading, so this evaluation went without them: the
   * review says so. Absent when every thread there was could be read.
   */
  unreadableThreads?: Thread[];
  /**
   * The evaluation graded an interview conversation too, so "found nothing" names it with the notes and
   * the diagram. Absent without one, and in evaluations saved before this was recorded.
   */
  gradedInterview?: true;
  /**
   * Shortcomings the model listed without a key point or gap to back them: kept out of the report, recorded
   * for debugging the grader. Absent in evaluations saved before shortcomings were checked.
   */
  unbackedShortcomings?: { dimension: DimensionId; what: string; basis: string }[];
  /**
   * Dimensions scored below 4 with no backed shortcoming left to explain the score: recorded by
   * `backShortcomings` for debugging the grader, never shown. Absent in evaluations saved before it was.
   */
  unexplainedScores?: { dimension: DimensionId; score: RubricScore }[];
  /**
   * Shortcomings backed by a key point the same evaluation marked `covered` (and not `prompted`, where the
   * shortcoming is what the prompt costs): a contradiction, recorded by
   * `backShortcomings` for debugging the grader, never shown. Absent in evaluations saved before it was.
   */
  shortcomingsOnCoveredKeyPoints?: { dimension: DimensionId; what: string; basis: string }[];
  /**
   * Reference depth not expected in the interview's time at this level: for learning. The model is told
   * not to count it against the candidate; code only drops "held back by" lines that nothing backs
   * (`backShortcomings`), never a score. Absent in evaluations saved before it was asked for.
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

/**
 * An answer being graded in the background, or whose grading failed: kept in followups.json, so a
 * reloaded page shows it (and the answer is not lost), until the grade replaces it or the answer is
 * submitted again.
 */
export interface FollowUpGrading {
  status: "running" | "error";
  /** The answer being graded; a graded one, if any, stays in `FollowUp.answer` until this one is graded. */
  answer: string;
  startedAt: string;
  /** The server process that started it (see run-context.ts): a grading of another one died with it. */
  bootId?: string;
  finishedAt?: string;
  error?: string;
}

export interface FollowUp {
  index: number;
  question: string;
  /** The graded answer, with its grade. */
  answer?: string;
  grade?: FollowUpGrade;
  answeredAt?: string;
  grading?: FollowUpGrading;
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
