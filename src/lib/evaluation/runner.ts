import "server-only";
import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  AttemptNotFoundError,
  attemptDir,
  getAttempt,
  getDataDir,
  getScene,
  setEvaluationSummary,
} from "@/lib/attempts/store";
import type { Attempt, EvaluationOutcome, EvaluationSummary } from "@/lib/attempts/types";
import { extractGraph, graphToText, type ExtractedGraph } from "@/lib/canvas/extract";
import { getQuestion } from "@/lib/content/load";
import type { Question } from "@/lib/content/parse";
import { CorruptFileError, readJson, writeFileAtomic } from "@/lib/fs/atomic";
import { getSettings, type Settings } from "@/lib/settings";
import { ClaudeCliError, runClaude } from "./claude-cli";
import { backShortcomings } from "./backing";
import { candidateText, markVerbatim } from "./evidence";
import { buildEvaluationPrompt, buildFollowUpPrompt, buildSystemPrompt } from "./prompt";
import { renderEvaluationMarkdown } from "./render";
import {
  evaluationJsonSchemaFor,
  followUpGradeJsonSchema,
  followUpGradeSchema,
  parseEvaluationOutput,
  storedEvaluationSchema,
  storedFollowUpsSchema,
} from "./schema";
import { computeScore } from "./score";
import { runContext } from "./run-context";
import { DEAD_RUN_ERROR, STALE_RUN_ERROR, failedRun, lastOutcome } from "./stale";
import type { EvaluationResult, EvaluationState, FollowUp } from "./types";

/** The request conflicts with the attempt's state (HTTP 409). */
export class EvaluationConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}
export class EvaluationRunningError extends EvaluationConflictError {
  constructor() {
    super("An evaluation is already running for this attempt");
  }
}
export class AttemptNotFinishedError extends EvaluationConflictError {
  constructor() {
    super("Finish the attempt before evaluating it");
  }
}
export class NoEvaluationError extends EvaluationConflictError {
  constructor() {
    super("This attempt has not been evaluated yet");
  }
}
export class FollowUpNotFoundError extends Error {
  constructor(index: number) {
    super(`There is no follow-up question ${index}`);
    this.name = "FollowUpNotFoundError";
  }
}

// Jobs of this process, on globalThis so every route bundle and dev hot reload share them. The authority
// on whether an evaluation runs: a "running" summary without a job here died with an earlier server.
type RunnerState = { running: Set<string>; followUpQueue: Map<string, Promise<void>> };
const g = globalThis as typeof globalThis & { __sdlEvaluationRunner?: RunnerState };
const state = (g.__sdlEvaluationRunner ??= { running: new Set(), followUpQueue: new Map() });

const jobKey = (slug: string, id: string) => `${slug}/${id}`;
const evaluationFile = (slug: string, id: string) => path.join(attemptDir(slug, id), "evaluation.json");
const markdownFile = (slug: string, id: string) => path.join(attemptDir(slug, id), "evaluation.md");
const followUpsFile = (slug: string, id: string) => path.join(attemptDir(slug, id), "followups.json");

async function requireAttempt(slug: string, id: string): Promise<Attempt> {
  const attempt = await getAttempt(slug, id);
  if (!attempt) throw new AttemptNotFoundError(slug, id);
  return attempt;
}

/** The CLI runs in `<dataDir>/.evaluator/`, never inside the repo. */
async function evaluatorCwd(): Promise<string> {
  const dir = path.join(getDataDir(), ".evaluator");
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

/** Reads one of this module's JSON files; a corrupt or hand-edited file reads as missing, with a warning. */
async function readValidated<T>(file: string, schema: z.ZodType<T>): Promise<T | null> {
  let raw: unknown;
  try {
    raw = await readJson<unknown>(file);
  } catch (err) {
    if (!(err instanceof CorruptFileError)) throw err;
    console.warn(`evaluation: ignoring corrupt ${file}`);
    return null;
  }
  if (raw === null) return null;
  const parsed = schema.safeParse(raw);
  if (parsed.success) return parsed.data;
  console.warn(`evaluation: ignoring ${file}, which does not have the expected shape`);
  return null;
}

/** Runs a zod parse of the model's output; a mismatch becomes a readable `ClaudeCliError`. */
function validated<T>(parse: () => T): T {
  try {
    return parse();
  } catch (err) {
    if (!(err instanceof z.ZodError)) throw err;
    throw new ClaudeCliError(`claude's answer does not match the expected format: ${z.prettifyError(err).slice(0, 300)}`);
  }
}

const isEmptyGraph = (g: ExtractedGraph) =>
  !g.nodes.length && !g.edges.length && !g.looseArrows.length && !g.annotations.length;

const liveElementCount = (elements: readonly unknown[]) =>
  elements.filter((e) => typeof e === "object" && e !== null && (e as { isDeleted?: unknown }).isDeleted !== true)
    .length;

const freshFollowUps = (r: EvaluationResult): FollowUp[] => r.followUpQuestions.map((question, index) => ({ index, question }));

async function writeFollowUps(slug: string, id: string, sessionId: string, followUps: FollowUp[]): Promise<void> {
  await writeFileAtomic(followUpsFile(slug, id), JSON.stringify({ sessionId, followUps }, null, 2));
}

/**
 * Marks the attempt's evaluation as running and starts it in the background; poll the attempt's
 * `evaluation` summary (or `getEvaluationState`) for the outcome.
 */
export async function startEvaluation(slug: string, id: string): Promise<EvaluationSummary> {
  const key = jobKey(slug, id);
  // Settings are read once: the run uses this model and language, and the summary names the model.
  const [attempt, question, settings] = await Promise.all([requireAttempt(slug, id), getQuestion(slug), getSettings()]);
  if (!question) throw new AttemptNotFoundError(slug, id);
  if (attempt.status !== "finished") throw new AttemptNotFinishedError();
  // Check and claim without an await in between, so concurrent starts (or a follow-up being graded,
  // which writes followups.json for the current session) cannot interleave with this run.
  if (state.running.has(key)) throw new EvaluationRunningError();
  if (state.followUpQueue.has(key)) {
    throw new EvaluationConflictError("A follow-up answer is being graded; try again when it is done");
  }
  state.running.add(key);

  // The score so far stays visible (lists, progress) until this run succeeds.
  const last = lastOutcome(attempt.evaluation);
  const summary: EvaluationSummary = {
    status: "running",
    startedAt: new Date().toISOString(),
    bootId: runContext().bootId,
    model: settings.evaluatorModel,
    ...(last && { last }),
  };
  try {
    await setEvaluationSummary(slug, id, summary);
  } catch (err) {
    state.running.delete(key);
    throw err;
  }
  void runEvaluation(slug, id, question, settings, summary.startedAt, last).finally(() => state.running.delete(key));
  return summary;
}

async function runEvaluation(
  slug: string,
  id: string,
  question: Question,
  settings: Settings,
  startedAt: string,
  last: EvaluationOutcome | undefined,
): Promise<void> {
  // The run's own model (also on its running summary), kept on a failed run too, so the advice after a
  // timeout names the model that ran.
  const model = settings.evaluatorModel;
  try {
    const attempt = await requireAttempt(slug, id);
    const elements = (await getScene(slug, id))?.elements ?? [];
    const graph = extractGraph(elements);
    const keyPointIds = question.keyPoints.map((k) => k.id);
    const graphText = isEmptyGraph(graph) ? "" : graphToText(graph);
    const prompt = buildEvaluationPrompt({
      question,
      graphText,
      canvasElements: liveElementCount(elements),
      notes: attempt.notes,
      elapsedSeconds: attempt.elapsedSeconds,
      revealedClarifications: attempt.revealedClarifications.length,
    });
    const run = await runClaude({
      prompt,
      systemPrompt: buildSystemPrompt(settings.feedbackLanguage),
      jsonSchema: evaluationJsonSchemaFor(keyPointIds),
      model,
      cwd: await evaluatorCwd(),
    });
    // Quotes are checked against what the model was shown, so only the candidate's words read as theirs;
    // a shortcoming no key point or gap backs is beyond the bar, so it is dropped (and recorded).
    const output = backShortcomings(
      markVerbatim(
        validated(() => parseEvaluationOutput(run.structured, keyPointIds)),
        candidateText(graphText, attempt.notes),
      ),
      question.keyPoints,
    );
    const result: EvaluationResult = {
      ...output,
      score: computeScore(output.dimensions, question.keyPoints, output.keyPoints),
      model,
      sessionId: run.sessionId,
      createdAt: new Date().toISOString(),
      durationMs: run.durationMs,
    };

    // The attempt may have been deleted meanwhile; do not recreate its directory.
    if (!(await getAttempt(slug, id))) return;
    // evaluation.json first: if the process dies before followups.json is replaced, the old file names
    // the old session and is rebuilt from this result on read.
    await writeFileAtomic(evaluationFile(slug, id), JSON.stringify(result, null, 2));
    await writeFileAtomic(markdownFile(slug, id), renderEvaluationMarkdown(result, question));
    await writeFollowUps(slug, id, result.sessionId, freshFollowUps(result));
    await setEvaluationSummary(slug, id, {
      status: "done",
      startedAt,
      finishedAt: result.createdAt,
      score: result.score,
      verdict: result.verdict,
      model: result.model,
    });
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    const failed: EvaluationSummary = {
      status: "error",
      startedAt,
      finishedAt: new Date().toISOString(),
      error,
      model,
      ...(last && { last }),
    };
    await setEvaluationSummary(slug, id, failed).catch((e: unknown) =>
      console.error(`evaluation: could not record the failure of ${slug}/${id}:`, e),
    );
  }
}

export async function getEvaluation(slug: string, id: string): Promise<EvaluationResult | null> {
  return readValidated<EvaluationResult>(evaluationFile(slug, id), storedEvaluationSchema);
}

/**
 * The attempt's evaluation summary and the latest result, if any. A "running" summary without a job in
 * this process reads as failed: its run died with an earlier server (or could not record its end).
 */
export async function getEvaluationState(slug: string, id: string): Promise<EvaluationState> {
  const key = jobKey(slug, id);
  // The job is looked for both before and after the read: one that ends while attempt.json is read
  // (its final write lands just after) or starts meanwhile is alive, not dead.
  const hadJob = state.running.has(key);
  const attempt = await requireAttempt(slug, id);
  let summary = attempt.evaluation ?? null;
  if (summary?.status === "running" && !hadJob && !state.running.has(key)) {
    summary = failedRun(summary, summary.bootId === runContext().bootId ? STALE_RUN_ERROR : DEAD_RUN_ERROR);
  }
  const result = await getEvaluation(slug, id);
  return result ? { summary, result } : { summary };
}

/**
 * The follow-ups of the current evaluation. `followups.json` counts only if it belongs to the
 * evaluation's session; otherwise (crash between writes, hand edits) they are rebuilt, unanswered.
 */
export async function getFollowUps(slug: string, id: string): Promise<FollowUp[]> {
  await requireAttempt(slug, id);
  const evaluation = await getEvaluation(slug, id);
  if (!evaluation) return [];
  const stored = await readValidated(followUpsFile(slug, id), storedFollowUpsSchema);
  if (stored?.sessionId === evaluation.sessionId) return stored.followUps;
  return freshFollowUps(evaluation);
}

/** Runs follow-up gradings of one attempt one at a time: they share a CLI session and `followups.json`. */
async function queued<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = state.followUpQueue.get(key) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  state.followUpQueue.set(key, tail);
  try {
    return await run;
  } finally {
    if (state.followUpQueue.get(key) === tail) state.followUpQueue.delete(key);
  }
}

/** Grades an answer in the evaluation's CLI session and saves it; answering the same index again overwrites it. */
export async function answerFollowUp(slug: string, id: string, index: number, answer: string): Promise<FollowUp> {
  const key = jobKey(slug, id);
  // Queued synchronously, so `startEvaluation` sees the grading from this call on.
  return queued(key, async () => {
    await requireAttempt(slug, id);
    if (state.running.has(key)) throw new EvaluationRunningError();
    const evaluation = await getEvaluation(slug, id);
    if (!evaluation) throw new NoEvaluationError();
    const current = (await getFollowUps(slug, id)).find((f) => f.index === index);
    if (!current) throw new FollowUpNotFoundError(index);

    const settings = await getSettings();
    const run = await runClaude({
      prompt: buildFollowUpPrompt({ question: current.question, answer }),
      systemPrompt: buildSystemPrompt(settings.feedbackLanguage),
      jsonSchema: followUpGradeJsonSchema,
      model: evaluation.model,
      resumeSessionId: evaluation.sessionId,
      cwd: await evaluatorCwd(),
    });
    const grade = validated(() => followUpGradeSchema.parse(run.structured));

    if ((await getEvaluation(slug, id))?.sessionId !== evaluation.sessionId) {
      throw new EvaluationConflictError("The attempt was re-evaluated while this answer was being graded");
    }
    const graded: FollowUp = { index, question: current.question, answer, grade, answeredAt: new Date().toISOString() };
    const followUps = (await getFollowUps(slug, id)).map((f) => (f.index === index ? graded : f));
    await writeFollowUps(slug, id, evaluation.sessionId, followUps);
    return graded;
  });
}
