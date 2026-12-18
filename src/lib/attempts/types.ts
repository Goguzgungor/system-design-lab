export const NOTE_SECTIONS = ["requirements", "estimation", "api", "dataModel", "deepDives"] as const;
export type NoteSection = (typeof NOTE_SECTIONS)[number];

/** Longest note section the API accepts. */
export const NOTE_MAX_LENGTH = 20_000;
/** Most elapsed time the API stores for an attempt (24 h). */
export const MAX_ELAPSED_SECONDS = 86_400;

export const NOTE_LABELS: Record<NoteSection, string> = {
  requirements: "Requirements",
  estimation: "Capacity Estimation",
  api: "API Design",
  dataModel: "Data Model",
  deepDives: "Deep Dives & Trade-offs",
};

export type AttemptStatus = "in-progress" | "finished";

export type Verdict = "strong-no-hire" | "no-hire" | "hire" | "strong-hire";

/** What a successful evaluation run produced, as the lists and progress show it. */
export interface EvaluationOutcome {
  score: number;
  verdict?: Verdict;
  model?: string;
  finishedAt: string;
}

export interface EvaluationSummary {
  status: "running" | "done" | "error";
  startedAt: string;
  finishedAt?: string;
  error?: string;
  score?: number;
  verdict?: Verdict;
  model?: string;
  /** The server process that started a run (see evaluation/run-context.ts): a run of another one died with it. */
  bootId?: string;
  /** The latest successful run's outcome, kept while a newer run is running and after it failed. */
  last?: EvaluationOutcome;
}

export interface Attempt {
  id: string;
  slug: string;
  status: AttemptStatus;
  createdAt: string;
  /** Last change to the attempt itself (notes, timer, clarifications, status, evaluation). */
  updatedAt: string;
  /** Last time the drawing was saved (it lives in its own file). */
  sceneSavedAt?: string;
  finishedAt?: string;
  /** Set at finish: nothing drawn and every note blank. */
  finishedEmpty?: boolean;
  elapsedSeconds: number;
  notes: Record<NoteSection, string>;
  revealedClarifications: number[];
  /** keyPointId -> ticked */
  selfCheck: Record<string, boolean>;
  evaluation?: EvaluationSummary;
}

export interface StoredScene {
  elements: unknown[];
  appState: Record<string, unknown>;
  files: Record<string, unknown>;
}
