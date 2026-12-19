import type { EvaluationSummary } from "@/lib/attempts/types";
import { THREADS, type Thread } from "@/lib/interview/types";
import { verdictLabel } from "@/lib/labels";
import {
  DIMENSIONS,
  GAP_SEVERITIES,
  KEY_POINT_STATUSES,
  type DimensionId,
  type EvaluationResult,
  type EvaluationState,
  type FollowUp,
  type GapSeverity,
  type KeyPointStatus,
  type RubricScore,
  type Shortcoming,
} from "./types";

/** How the review page shows an attempt's evaluation (browser-safe helpers). */

/** How often the page asks for the status of a running evaluation. */
export const POLL_INTERVAL_MS = 2000;
/**
 * A run still going after this long is slower than usual: 3 minutes for sonnet and haiku aliases (a run
 * takes under a minute), 6 for opus (about 4-5 minutes), fable, full model names and anything unknown. Both
 * are within the CLI's default 10-minute timeout, and are capped at 60% of a shorter one (CLAUDE_TIMEOUT_MS) so the
 * note still comes before the run is stopped. A run that died with the server reads as failed at once,
 * so this is only about slowness.
 */
export const TAKING_LONG_AFTER_SECONDS = { fast: 3 * 60, other: 6 * 60 } as const;
const FAST_MODEL_ALIAS = /^(sonnet|haiku)(\[[^\]]*\])?$/;

export type EvaluationPhase = "never" | "running" | "error" | "done";

export interface EvaluationView {
  phase: EvaluationPhase;
  summary: EvaluationSummary | null;
  /** The latest run's result: only when that run is done (and its file could be read). */
  current?: EvaluationResult;
  /** A result left from an earlier run while the latest is running or failed; never to be shown as current. */
  previous?: EvaluationResult;
}

/** The latest summary's status decides what is shown; a result only counts as current once that run is done. */
export function evaluationView({ summary, result }: EvaluationState): EvaluationView {
  if (!summary) return { phase: "never", summary: null };
  if (summary.status === "done") return result ? { phase: "done", summary, current: result } : { phase: "done", summary };
  const phase = summary.status;
  return result ? { phase, summary, previous: result } : { phase, summary };
}

export interface PollStep {
  /** Poll again: the run is still going. */
  continue: boolean;
  /** Re-render the page's server parts (the header's score, the key points' assessments, the follow-ups). */
  refresh: boolean;
  toast: { tone: "success" | "error"; title: string; description?: string } | null;
  /** The run (by its start time) whose end has been announced. */
  announced: string | null;
}

/**
 * What to do with one poll's answer while following a run: keep going while it runs; once it ended,
 * refresh the page and announce the outcome, once per run (`announced` carries over between polls).
 */
export function pollStep(next: EvaluationState, announced: string | null): PollStep {
  const { summary } = next;
  if (summary?.status === "running") return { continue: true, refresh: false, toast: null, announced };
  if (!summary || announced === summary.startedAt) return { continue: false, refresh: true, toast: null, announced };
  const toast: PollStep["toast"] =
    summary.status === "done"
      ? {
          tone: "success",
          title: "The interviewer's evaluation is ready",
          ...(summary.score !== undefined &&
            summary.verdict && { description: `${summary.score}/100 · ${verdictLabel(summary.verdict)}` }),
        }
      : { tone: "error", title: "The evaluation failed", ...(summary.error && { description: summary.error }) };
  return { continue: false, refresh: true, toast, announced: summary.startedAt };
}

/**
 * Starting was refused with a conflict (409): show the server's latest state, and follow it without an
 * error when a run is going (started meanwhile, e.g. in another tab); otherwise say why it didn't start.
 */
export function startConflictOutcome(
  latest: EvaluationState | null,
  message: string,
): { state: EvaluationState | null; startError: string | null } {
  return { state: latest, startError: latest?.summary?.status === "running" ? null : message };
}

/** Whether the follow-up's answer is being graded (not yet graded, and not failed). */
export const isGrading = (f: FollowUp): boolean => f.grading?.status === "running";

/** When the follow-up last changed: its answer graded, a grading started or a grading ended (all server times). */
function changedAt(f: FollowUp): number {
  const times = [f.answeredAt, f.grading?.startedAt, f.grading?.finishedAt].map((t) => (t ? Date.parse(t) : NaN));
  return Math.max(-Infinity, ...times.filter((t) => !Number.isNaN(t)));
}

/**
 * The follow-ups shown (`current`) updated with newer data (`incoming`: from the server, or a submit's
 * answer): per question, the one that changed last wins, and `incoming` on a tie (a grading the server
 * read as failed has the same start as the running one shown). So a read from before a submit, or an
 * older page render, never takes back an answer submitted or graded since.
 */
export function mergeFollowUps(current: readonly FollowUp[], incoming: readonly FollowUp[]): FollowUp[] {
  const byIndex = new Map(incoming.map((f) => [f.index, f]));
  return current.map((c) => {
    const i = byIndex.get(c.index);
    return i && changedAt(i) >= changedAt(c) ? i : c;
  });
}

/**
 * Submitting an answer was refused with a conflict (409), and `latest` is what the server has now: null
 * (follow it, no error) when that follow-up is being graded (submitted meanwhile, e.g. in another tab),
 * otherwise the reason it was refused.
 */
export function submitConflictOutcome(latest: readonly FollowUp[] | null, index: number, message: string): string | null {
  const followUp = latest?.find((f) => f.index === index);
  return followUp && isGrading(followUp) ? null : message;
}

export type CliErrorHint = "login" | "install" | "timeout";

/**
 * What the user can do about a CLI error: log in (the CLI starts, but has no valid login or API key),
 * install it (the CLI itself was not found: not any "not found", such as a deleted attempt), or use a
 * faster model or a longer limit (it timed out); null when it is something else (a bad answer).
 */
export function cliErrorHint(error: string): CliErrorHint | null {
  if (/\blog(?:ged)? ?in\b|api[ _-]?key|\bauth\b|oauth|authenticat|unauthori[sz]ed|credential|\b401\b/i.test(error)) {
    return "login";
  }
  if (/claude CLI not found|\bENOENT\b/i.test(error)) return "install";
  if (/\btimed out after\b/i.test(error)) return "timeout";
  return null;
}

const UNREADABLE_THREAD_NOTE: Record<Thread, string> = {
  interview: "The interview conversation couldn't be read, so this evaluation didn't include it.",
  debrief: "The discussion with the interviewer couldn't be read, so this evaluation didn't include it.",
};

/** What the evaluation went without, one line per thread that couldn't be read when grading. */
export function unreadableThreadNotes({ unreadableThreads }: Pick<EvaluationResult, "unreadableThreads">): string[] {
  return THREADS.filter((t) => unreadableThreads?.includes(t)).map((t) => UNREADABLE_THREAD_NOTE[t]);
}

/** Critical first, then major, then minor; the evaluator's order within a severity. */
export function sortGapsBySeverity<T extends { severity: GapSeverity }>(gaps: readonly T[]): T[] {
  return [...gaps].sort((a, b) => GAP_SEVERITIES.indexOf(a.severity) - GAP_SEVERITIES.indexOf(b.severity));
}

/** Whole seconds from `startedAt` to `now`; 0 for a start in the future or an unreadable date. */
export function elapsedSeconds(startedAt: string, now: number): number {
  const start = Date.parse(startedAt);
  if (Number.isNaN(start)) return 0;
  return Math.max(0, Math.floor((now - start) / 1000));
}

/** Whether `model` is a fast alias (sonnet, haiku); false for any other and for an unknown one. */
export function isFastModel(model: string | undefined): boolean {
  return model !== undefined && FAST_MODEL_ALIAS.test(model.trim().toLowerCase());
}

/**
 * Whether a run of `model` (unknown: undefined) is slow after `seconds`; see `TAKING_LONG_AFTER_SECONDS`.
 * With the CLI's timeout, the threshold is at most 60% of it.
 */
export function isTakingLong(seconds: number, model: string | undefined, timeoutMs?: number): boolean {
  const threshold = TAKING_LONG_AFTER_SECONDS[isFastModel(model) ? "fast" : "other"];
  return seconds >= (timeoutMs === undefined ? threshold : Math.min(threshold, (timeoutMs / 1000) * 0.6));
}

export interface DimensionRow {
  id: DimensionId;
  label: string;
  score: RubricScore;
  justification: string;
  /** Backed shortcomings only (unbacked ones were dropped before saving); empty for older evaluations. */
  shortcomings: Shortcoming[];
}

/** The scored dimensions in rubric order, with their labels. */
export function dimensionRows({ dimensions }: Pick<EvaluationResult, "dimensions">): DimensionRow[] {
  return DIMENSIONS.flatMap(({ id, label }) => {
    const scored = dimensions.find((d) => d.id === id);
    return scored
      ? [{ id, label, score: scored.score, justification: scored.justification, shortcomings: scored.shortcomings ?? [] }]
      : [];
  });
}

export function keyPointCoverage(statuses: readonly KeyPointStatus[]): Record<KeyPointStatus, number> {
  const counts = Object.fromEntries(KEY_POINT_STATUSES.map((s) => [s, 0])) as Record<KeyPointStatus, number>;
  for (const s of statuses) counts[s] += 1;
  return counts;
}

/** Model aliases offered in Settings. */
export const EVALUATOR_MODELS = ["opus", "sonnet", "fable"] as const;

/**
 * What to expect of a model, for choosing one. The CLI documents `fable` only as an alias of a latest
 * model, so it is described as an alternative rather than with made-up traits.
 */
export function evaluatorModelHint(model: string): string {
  switch (model) {
    case "opus":
      return "The deepest review; a run can take a few minutes.";
    case "sonnet":
      return "Fast: a run takes under a minute, with a lighter review.";
    case "fable":
      return "An alternative model.";
    default:
      return "Set by hand in settings.json.";
  }
}

/** The offered models, plus the current one when it is something else (set by hand in settings.json). */
export function evaluatorModelOptions(current: string): string[] {
  const offered: readonly string[] = EVALUATOR_MODELS;
  return offered.includes(current) ? [...offered] : [...offered, current];
}
