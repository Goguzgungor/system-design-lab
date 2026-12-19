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
  /** Last time the drawing was saved (it lives in its own file). Each save gets a later time than the one before. */
  sceneSavedAt?: string;
  /**
   * The workspace tab that saved the drawing last (a random id per tab), so that tab's own later saves
   * aren't mistaken for an out-of-date tab's. Unset when saved by a page that sends no tab id.
   */
  sceneSavedBy?: string;
  finishedAt?: string;
  /**
   * Set when finished: true when nothing was drawn, every note section was blank and the candidate typed
   * nothing to the interviewer (see `spokeInInterview`). Such an attempt doesn't make its question solved.
   * Missing on attempts finished before this was recorded (not empty).
   */
  finishedEmpty?: boolean;
  elapsedSeconds: number;
  notes: Record<NoteSection, string>;
  revealedClarifications: number[];
  /** keyPointId -> ticked */
  selfCheck: Record<string, boolean>;
  evaluation?: EvaluationSummary;
}

/** The `code` of the 500 for a data file that can't be read: retrying won't fix it, so nothing retries it. */
export const CORRUPT_FILE = "corrupt-file";

/** The `error` of the 409 a scene save gets when another tab saved a newer drawing since this tab's base. */
export const SCENE_CHANGED = "scene-changed";

/** What a scene save is based on, so the server can refuse a tab that missed another tab's drawing. */
export interface SceneSaveBase {
  /** The `sceneSavedAt` this tab last saw: on page load, then returned by its own saves (null: none yet). */
  baseSceneSavedAt: string | null;
  /** This tab's id (see `Attempt.sceneSavedBy`). */
  tabId: string;
}

export interface StoredScene {
  elements: unknown[];
  appState: Record<string, unknown>;
  files: Record<string, unknown>;
}
