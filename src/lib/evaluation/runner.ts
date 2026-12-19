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
  withAttemptLock,
  withDataDir,
} from "@/lib/attempts/store";
import type { Attempt, EvaluationOutcome, EvaluationSummary } from "@/lib/attempts/types";
import { extractGraph, graphToText, type ExtractedGraph } from "@/lib/canvas/extract";
import { designElements } from "@/lib/canvas/markers";
import { getQuestion } from "@/lib/content/load";
import type { Question } from "@/lib/content/parse";
import { CorruptFileError, readJson, writeFileAtomic } from "@/lib/fs/atomic";
import { getConversation } from "@/lib/interview/store";
import { THREADS, type ChatMessage, type Thread } from "@/lib/interview/types";
import { getSettings, type Settings } from "@/lib/settings";
import { ClaudeCliError, resolveBin, runClaude } from "./claude-cli";
import { backShortcomings } from "./backing";
import { candidateSaid, candidateText, markVerbatim } from "./evidence";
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
import { DEAD_RUN_ERROR, STALE_RUN_ERROR, failedRun, lastOutcome, settledGrading } from "./stale";
import type { EvaluationResult, EvaluationState, FollowUp, FollowUpGrading } from "./types";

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
export class FollowUpGradingError extends EvaluationConflictError {
  constructor() {
    super("This answer is already being graded");
  }
}
export class FollowUpNotFoundError extends Error {
  constructor(index: number) {
    super(`There is no follow-up question ${index}`);
    this.name = "FollowUpNotFoundError";
  }
}

// Jobs of this process, on globalThis so every route bundle and dev hot reload share them. The authority
// on whether an evaluation runs, or a follow-up answer is graded (`grading`: the follow-up indices of each
// attempt): a "running" summary or grading without a job here died with an earlier server.
type RunnerState = {
  running: Set<string>;
  followUpQueue: Map<string, Promise<void>>;
  // Optional: a dev hot reload keeps the state of code from before it existed.
  grading?: Map<string, Set<number>>;
  // Optional, like `grading`. The jobs of each attempt that are recording their outcome (see `markRecording`).
  recording?: Map<string, Set<Promise<void>>>;
};
const g = globalThis as typeof globalThis & { __sdlEvaluationRunner?: RunnerState };
const state: RunnerState = (g.__sdlEvaluationRunner ??= { running: new Set(), followUpQueue: new Map() });
const grading = (state.grading ??= new Map<string, Set<number>>());
const recording = (state.recording ??= new Map<string, Set<Promise<void>>>());

const jobKey = (slug: string, id: string) => `${slug}/${id}`;
const evaluationFile = (slug: string, id: string) => path.join(attemptDir(slug, id), "evaluation.json");
const markdownFile = (slug: string, id: string) => path.join(attemptDir(slug, id), "evaluation.md");
const followUpsFile = (slug: string, id: string) => path.join(attemptDir(slug, id), "followups.json");

async function requireAttempt(slug: string, id: string): Promise<Attempt> {
  const attempt = await getAttempt(slug, id);
  if (!attempt) throw new AttemptNotFoundError(slug, id);
  return attempt;
}

/**
 * What a background job runs with, resolved once when it starts: the data folder and the CLI. A later
 * change to `DATA_DIR` or `CLAUDE_BIN` (a test's teardown while the job still runs) never redirects it.
 */
type JobEnv = { dataDir: string; bin: string };

/** Starts a job: `start` and everything it starts read and write `env.dataDir` (see `withDataDir`). */
function inJobEnv<T>(start: (env: JobEnv) => Promise<T>): Promise<T> {
  const env: JobEnv = { dataDir: getDataDir(), bin: resolveBin() };
  return withDataDir(env.dataDir, () => start(env));
}

/** The CLI runs in `<dataDir>/.evaluator/`, never inside the repo. */
async function evaluatorCwd(dataDir: string): Promise<string> {
  const dir = path.join(dataDir, ".evaluator");
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

/**
 * Marks `job` (an evaluation or a grading of attempt `key`) as recording its outcome, its last write, until
 * it ends. That write can be seen before the job hears it is done and leaves `running` or `grading`, so a
 * start that comes once the outcome is seen waits for the job (`outcomesRecorded`) instead of refusing as
 * if it still ran.
 */
function markRecording(key: string, job: Promise<void>): void {
  const jobs = recording.get(key) ?? new Set<Promise<void>>();
  recording.set(key, jobs.add(job));
  const done = () => {
    jobs.delete(job);
    if (jobs.size === 0 && recording.get(key) === jobs) recording.delete(key);
  };
  job.then(done, done);
}

async function outcomesRecorded(key: string): Promise<void> {
  await Promise.all(recording.get(key) ?? []);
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

/**
 * A conversation thread of the attempt, for grading; null when it can't be read. An unreadable one doesn't
 * keep the attempt from being graded: it goes without it, with a warning (as the workspace does with an
 * unreadable interview), and the result records it (`unreadableThreads`) so the review says so.
 */
async function readThread(slug: string, id: string, thread: Thread): Promise<ChatMessage[] | null> {
  try {
    return await getConversation(slug, id, thread);
  } catch (err) {
    if (!(err instanceof CorruptFileError)) throw err;
    console.warn(`evaluation: grading ${slug}/${id} without its unreadable ${thread}.json`);
    return null;
  }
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

/** What is drawn, readable or not ("?" notes are not part of the design). */
const liveElementCount = (elements: readonly unknown[]) => designElements(elements).length;

const freshFollowUps = (r: EvaluationResult): FollowUp[] => r.followUpQuestions.map((question, index) => ({ index, question }));

async function writeFollowUps(slug: string, id: string, sessionId: string, followUps: FollowUp[]): Promise<void> {
  await writeFileAtomic(followUpsFile(slug, id), JSON.stringify({ sessionId, followUps }, null, 2));
}

/** The follow-ups stored for `evaluation`, or its fresh ones when followups.json belongs to another session. */
async function storedFollowUps(slug: string, id: string, evaluation: EvaluationResult): Promise<FollowUp[]> {
  const stored = await readValidated(followUpsFile(slug, id), storedFollowUpsSchema);
  return stored?.sessionId === evaluation.sessionId ? stored.followUps : freshFollowUps(evaluation);
}

/**
 * Marks the attempt's evaluation as running and starts it in the background; poll the attempt's
 * `evaluation` summary (or `getEvaluationState`) for the outcome.
 */
export function startEvaluation(slug: string, id: string): Promise<EvaluationSummary> {
  return inJobEnv((env) => beginEvaluation(slug, id, env));
}

async function beginEvaluation(slug: string, id: string, env: JobEnv): Promise<EvaluationSummary> {
  const key = jobKey(slug, id);
  await outcomesRecorded(key);
  // Settings are read once: the run uses this model and language, and the summary names the model.
  const [attempt, question, settings] = await Promise.all([requireAttempt(slug, id), getQuestion(slug), getSettings()]);
  if (!question) throw new AttemptNotFoundError(slug, id);
  if (attempt.status !== "finished") throw new AttemptNotFinishedError();
  // Check and claim without an await in between, so concurrent starts (or a follow-up being graded,
  // which writes followups.json for the current session) cannot interleave with this run.
  if (state.running.has(key)) throw new EvaluationRunningError();
  if (grading.get(key)?.size) {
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
  const job: Promise<void> = runEvaluation(slug, id, question, settings, summary.startedAt, last, env, () =>
    markRecording(key, job),
  ).finally(() => state.running.delete(key));
  return summary;
}

async function runEvaluation(
  slug: string,
  id: string,
  question: Question,
  settings: Settings,
  startedAt: string,
  last: EvaluationOutcome | undefined,
  env: JobEnv,
  /** Called right before the outcome (done or failed) is written to the summary. */
  onRecording: () => void,
): Promise<void> {
  // The run's own model (also on its running summary), kept on a failed run too, so the advice after a
  // timeout names the model that ran.
  const model = settings.evaluatorModel;
  try {
    const attempt = await requireAttempt(slug, id);
    const elements = (await getScene(slug, id))?.elements ?? [];
    const threads = await Promise.all(THREADS.map((thread) => readThread(slug, id, thread)));
    const unreadableThreads = THREADS.filter((_, i) => threads[i] === null);
    const [interview, debrief] = threads.map((messages) => messages ?? []);
    const graph = extractGraph(elements);
    const keyPointIds = question.keyPoints.map((k) => k.id);
    const graphText = isEmptyGraph(graph) ? "" : graphToText(graph);
    const prompt = buildEvaluationPrompt({
      question,
      graphText,
      canvasElements: liveElementCount(elements),
      notes: attempt.notes,
      elapsedSeconds: attempt.elapsedSeconds,
      revealedClarifications: attempt.revealedClarifications,
      interview,
      // A discussion of the previous evaluation, on a re-run.
      ...(debrief.length > 0 && { debrief }),
    });
    const run = await runClaude({
      prompt,
      systemPrompt: buildSystemPrompt(settings.feedbackLanguage, {
        conversation: interview.length > 0,
        debrief: debrief.length > 0,
      }),
      // With an interview, each key point also says whether it came after the interviewer's prompt.
      jsonSchema: evaluationJsonSchemaFor(keyPointIds, { conversation: interview.length > 0 }),
      model,
      cwd: await evaluatorCwd(env.dataDir),
      bin: env.bin,
    });
    // Quotes are checked against what the model was shown, so only the candidate's words read as theirs
    // (written, or said in the interview, never in the debrief); a shortcoming no key point or gap backs is
    // beyond the bar, so it is dropped (and recorded).
    const output = backShortcomings(
      markVerbatim(
        validated(() => parseEvaluationOutput(run.structured, keyPointIds)),
        candidateText(graphText, attempt.notes),
        candidateSaid(interview),
      ),
      question.keyPoints,
    );
    const result: EvaluationResult = {
      ...output,
      ...(unreadableThreads.length > 0 && { unreadableThreads }),
      ...(interview.length > 0 && { gradedInterview: true as const }),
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
    await withAttemptLock(slug, id, () => writeFollowUps(slug, id, result.sessionId, freshFollowUps(result)));
    onRecording();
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
    onRecording();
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
 * A grading recorded as running without a job in this process reads as failed (see `settledGrading`).
 */
export async function getFollowUps(slug: string, id: string): Promise<FollowUp[]> {
  const key = jobKey(slug, id);
  // The jobs are looked for both before and after the read: one that ends while the file is read (its
  // final write lands just after) or starts meanwhile is alive, not dead.
  const before = new Set(grading.get(key));
  await requireAttempt(slug, id);
  const evaluation = await getEvaluation(slug, id);
  if (!evaluation) return [];
  const followUps = await storedFollowUps(slug, id, evaluation);
  const { bootId } = runContext();
  return followUps.map((f) =>
    settledGrading(f, { hasJob: before.has(f.index) || !!grading.get(key)?.has(f.index), bootId }),
  );
}

/**
 * Changes follow-up `index` of the evaluation `sessionId` in followups.json, under the attempt's lock.
 * Null, writing nothing, when the attempt was deleted or re-evaluated meanwhile (or has no such index).
 */
async function updateFollowUp(
  slug: string,
  id: string,
  sessionId: string,
  index: number,
  change: (followUp: FollowUp) => FollowUp,
): Promise<FollowUp | null> {
  return withAttemptLock(slug, id, async () => {
    if (!(await getAttempt(slug, id))) return null;
    const evaluation = await getEvaluation(slug, id);
    if (evaluation?.sessionId !== sessionId) return null;
    const followUps = await storedFollowUps(slug, id, evaluation);
    const current = followUps.find((f) => f.index === index);
    if (!current) return null;
    const changed = change(current);
    await writeFollowUps(slug, id, sessionId, followUps.map((f) => (f === current ? changed : f)));
    return changed;
  });
}

/** Runs follow-up gradings of one attempt one at a time: they share a CLI session. */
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

/**
 * Starts grading an answer in the evaluation's CLI session, in the background: records the grading in
 * followups.json (a reloaded page reads it back) and returns the follow-up with it. Poll `getFollowUps`
 * for the outcome: the grade (answering the same index again overwrites the old one) or the failure.
 * Refused while that follow-up is being graded already, so a second submit never starts another CLI call.
 */
export function startFollowUpGrading(slug: string, id: string, index: number, answer: string): Promise<FollowUp> {
  return inJobEnv((env) => beginFollowUpGrading(slug, id, index, answer, env));
}

async function beginFollowUpGrading(
  slug: string,
  id: string,
  index: number,
  answer: string,
  env: JobEnv,
): Promise<FollowUp> {
  const key = jobKey(slug, id);
  await outcomesRecorded(key);
  await requireAttempt(slug, id);
  const evaluation = await getEvaluation(slug, id);
  if (!evaluation) throw new NoEvaluationError();
  const current = (await getFollowUps(slug, id)).find((f) => f.index === index);
  if (!current) throw new FollowUpNotFoundError(index);

  // Check and claim without an await in between, so concurrent submits (another tab, a reload) cannot
  // both start, and `startEvaluation` sees the grading from here on.
  if (state.running.has(key)) throw new EvaluationRunningError();
  const indices = grading.get(key) ?? new Set<number>();
  if (indices.has(index)) throw new FollowUpGradingError();
  indices.add(index);
  grading.set(key, indices);
  const release = () => {
    indices.delete(index);
    if (indices.size === 0 && grading.get(key) === indices) grading.delete(key);
  };

  const run: FollowUpGrading = {
    status: "running",
    answer,
    startedAt: new Date().toISOString(),
    bootId: runContext().bootId,
  };
  const started = await updateFollowUp(slug, id, evaluation.sessionId, index, (f) => ({ ...f, grading: run })).catch(
    (err: unknown) => {
      release();
      throw err;
    },
  );
  if (!started) {
    release();
    throw new EvaluationConflictError("The attempt changed while the answer was being submitted; reload the page");
  }
  // The job is released only once its outcome is written: a "running" grading without a job is dead.
  const job: Promise<void> = queued(key, () =>
    gradeFollowUp(slug, id, evaluation, started, run, env, () => markRecording(key, job)),
  ).finally(release);
  return started;
}

/** Grades `run.answer` and records the outcome on the follow-up: the grade, or why grading failed. Never throws. */
async function gradeFollowUp(
  slug: string,
  id: string,
  evaluation: EvaluationResult,
  { index, question }: FollowUp,
  run: FollowUpGrading,
  env: JobEnv,
  /** Called right before the outcome (the grade or the failure) is written to followups.json. */
  onRecording: () => void,
): Promise<void> {
  // Only this grading's own record is replaced.
  const ours = (f: FollowUp) => f.grading?.startedAt === run.startedAt;
  try {
    const settings = await getSettings();
    // The evaluation's session graded the conversation as part of the answer: the follow-up does too.
    const [interview, debrief] = await Promise.all(THREADS.map((thread) => readThread(slug, id, thread)));
    const result = await runClaude({
      prompt: buildFollowUpPrompt({ question, answer: run.answer }),
      systemPrompt: buildSystemPrompt(settings.feedbackLanguage, {
        conversation: (interview ?? []).length > 0,
        debrief: (debrief ?? []).length > 0,
      }),
      jsonSchema: followUpGradeJsonSchema,
      model: evaluation.model,
      resumeSessionId: evaluation.sessionId,
      cwd: await evaluatorCwd(env.dataDir),
      bin: env.bin,
    });
    const grade = validated(() => followUpGradeSchema.parse(result.structured));
    const answeredAt = new Date().toISOString();
    // Dropped (null) when the attempt was deleted or re-evaluated meanwhile.
    onRecording();
    await updateFollowUp(slug, id, evaluation.sessionId, index, (f) =>
      ours(f) ? { index, question, answer: run.answer, grade, answeredAt } : f,
    );
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    const failed: FollowUpGrading = { ...run, status: "error", finishedAt: new Date().toISOString(), error };
    onRecording();
    await updateFollowUp(slug, id, evaluation.sessionId, index, (f) => (ours(f) ? { ...f, grading: failed } : f)).catch(
      (e: unknown) => console.error(`evaluation: could not record the failed grading of ${slug}/${id} #${index}:`, e),
    );
  }
}
