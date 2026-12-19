import "server-only";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { AttemptNotFoundError, getAttempt, getDataDir, getScene, withDataDir } from "@/lib/attempts/store";
import type { Attempt } from "@/lib/attempts/types";
import { extractGraph, graphToText } from "@/lib/canvas/extract";
import { designElements } from "@/lib/canvas/markers";
import { getQuestion } from "@/lib/content/load";
import type { Question } from "@/lib/content/parse";
import { ClaudeCliError, resolveBin, runClaude, streamClaude } from "@/lib/evaluation/claude-cli";
import { renderEvaluationMarkdown } from "@/lib/evaluation/render";
import { getEvaluation, getEvaluationState } from "@/lib/evaluation/runner";
import { getSettings } from "@/lib/settings";
import { canvasQuestions } from "./canvas-questions";
import { buildDebriefTurnPrompt, buildInterviewTurnPrompt, buildInterviewerSystemPrompt, checkInJsonSchema } from "./prompt";
import { appendMessages, getConversation, getSeenWork, saveSeenWork } from "./store";
import { CONVERSATION_BUSY, CONVERSATION_CLOSED, REPLY_INTERRUPTED, type ChatMessage, type ConversationState, type Thread } from "./types";
import { hasChanges, workChanges, type WorkSnapshot } from "./work-changes";

/** How long one interviewer turn (a reply or a check-in) may take. */
export const TURN_TIMEOUT_MS = 180_000;

// The `error` of a thread whose last message is the candidate's with no turn running (in types.ts, so the
// conversation UI can recognise it).
export { REPLY_INTERRUPTED };

/** The request conflicts with the conversation's state (HTTP 409); `code` tells the cases apart. */
export class ConversationConflictError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = new.target.name;
  }
}
export class ConversationBusyError extends ConversationConflictError {
  constructor() {
    super("The interviewer is still answering", CONVERSATION_BUSY);
  }
}
export class ConversationClosedError extends ConversationConflictError {
  constructor(message: string) {
    super(message, CONVERSATION_CLOSED);
  }
}
export class NothingToRetryError extends ConversationConflictError {
  constructor() {
    super("There is nothing to retry: the interviewer has answered", "nothing-to-retry");
  }
}
/** Not a conflict: the request names a clarifying question the question does not have (HTTP 400). */
export class ClarificationNotFoundError extends Error {
  constructor(index: number) {
    super(`There is no clarifying question ${index}`);
    this.name = "ClarificationNotFoundError";
  }
}

type TurnKind = "reply" | "checkin";
interface Job {
  /** "clarify": an authored question and answer being added; it holds the thread but shows nothing. */
  kind: TurnKind | "clarify";
  startedAt: string;
  /** A reply's text so far. */
  partial: string;
  /** The id the turn's message gets, so a state read right after it is stored doesn't show it twice. */
  messageId: string;
  /** Settles once the turn has recorded its outcome (its message, or its error) and left `jobs`. */
  done: Promise<void>;
  /**
   * Aborted when the candidate speaks over a check-in, or the attempt is finished during one: its CLI is
   * stopped and its outcome dropped.
   */
  superseded: AbortController;
}
type RunnerState = {
  /** What holds each attempt and thread: a running turn or a clarification being added; at most one. */
  jobs: Map<string, Job>;
  /** Why the last turn of each attempt and thread failed, until another turn starts. */
  errors: Map<string, { kind: TurnKind; message: string }>;
};
// On globalThis, like the evaluation runner's jobs, so every route bundle and dev hot reload share them.
// After a restart nothing runs: an unanswered last message then reads as interrupted (REPLY_INTERRUPTED).
const g = globalThis as typeof globalThis & { __sdlConversationRunner?: RunnerState };
const state: RunnerState = (g.__sdlConversationRunner ??= { jobs: new Map(), errors: new Map() });

const jobKey = (slug: string, id: string, thread: Thread) => `${slug}/${id}/${thread}`;
const now = () => new Date().toISOString();

/** What a turn runs with, resolved when it starts (see the evaluation runner's `inJobEnv`). */
type JobEnv = { dataDir: string; bin: string };

function inJobEnv<T>(start: (env: JobEnv) => Promise<T>): Promise<T> {
  const env: JobEnv = { dataDir: getDataDir(), bin: resolveBin() };
  return withDataDir(env.dataDir, () => start(env));
}

/** The CLI runs in `<dataDir>/.interviewer/`, an empty folder of its own, never inside the repo. */
export async function interviewerCwd(dataDir: string): Promise<string> {
  const dir = path.join(dataDir, ".interviewer");
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

async function requireAttempt(slug: string, id: string): Promise<Attempt> {
  const attempt = await getAttempt(slug, id);
  if (!attempt) throw new AttemptNotFoundError(slug, id);
  return attempt;
}

/**
 * Why the thread takes no new turns, or null when it is open: the interview runs until the attempt is
 * finished; the debrief opens once it is finished and evaluated, and pauses while it is re-evaluated. A
 * failed re-evaluation keeps the earlier result, so the debrief stays open on that one.
 */
async function closedReason(slug: string, id: string, attempt: Attempt, thread: Thread): Promise<string | null> {
  if (thread === "interview") return attempt.status === "finished" ? "The interview is over: this attempt is finished" : null;
  if (attempt.status !== "finished") return "The debrief opens once the attempt is finished and evaluated";
  const evaluation = await getEvaluationState(slug, id);
  if (evaluation.summary?.status === "running") return "The evaluation is running; the debrief continues when it is done";
  return evaluation.result ? null : "The debrief opens once the attempt is evaluated";
}

async function openThread(slug: string, id: string, thread: Thread): Promise<{ attempt: Attempt; question: Question }> {
  const [attempt, question] = await Promise.all([requireAttempt(slug, id), getQuestion(slug)]);
  if (!question) throw new AttemptNotFoundError(slug, id);
  const closed = await closedReason(slug, id, attempt, thread);
  if (closed) throw new ConversationClosedError(closed);
  return { attempt, question };
}

const unanswered = (messages: ChatMessage[]) => messages.at(-1)?.role === "candidate";

/** The state shown for `messages`: the running turn, else (on an open thread) why the last one failed. */
function stateOf(key: string, messages: ChatMessage[], open: boolean): ConversationState {
  const job = state.jobs.get(key);
  // A turn whose message is already stored is only leaving `jobs`; a clarification is never pending.
  if (job && job.kind !== "clarify" && !messages.some((m) => m.id === job.messageId)) {
    return { messages, pending: { kind: job.kind, partial: job.kind === "reply" ? job.partial : "" }, error: null };
  }
  if (!open) return { messages, pending: null, error: null };
  const failed = state.errors.get(key);
  const error = failed?.message ?? (unanswered(messages) ? REPLY_INTERRUPTED : null);
  return { messages, pending: null, error };
}

/** The thread's messages, the turn running for it (a reply's text so far) and why the last turn failed. */
export async function getConversationState(slug: string, id: string, thread: Thread): Promise<ConversationState> {
  const key = jobKey(slug, id, thread);
  const attempt = await requireAttempt(slug, id);
  // Settled first: a turn that ends while this is worked out (the debrief reads the evaluation's state) is
  // then seen ending by the checks below, never as a running turn missing from what was read.
  const open = (await closedReason(slug, id, attempt, thread)) === null;
  const before = state.jobs.get(key);
  let messages = await getConversation(slug, id, thread);
  // The turn ended while the file was read: read again for the message (or the error) it recorded.
  if (before && state.jobs.get(key) !== before) messages = await getConversation(slug, id, thread);
  return stateOf(key, messages, open);
}

/**
 * Takes the thread for a turn or a clarification, without an await between the checks and the claim. A
 * running check-in gives way to anything the candidate does (it is silent, so nothing visible is
 * answering): it is stopped and its outcome dropped. Anything else holding the thread makes it busy.
 */
function claim<K extends Job["kind"]>(key: string, kind: K): Job & { kind: K } {
  const current = state.jobs.get(key);
  if (current) {
    if (current.kind !== "checkin" || kind === "checkin") throw new ConversationBusyError();
    current.superseded.abort();
  }
  const job: Job & { kind: K } = {
    kind,
    startedAt: now(),
    partial: "",
    messageId: randomUUID(),
    done: Promise.resolve(),
    superseded: new AbortController(),
  };
  state.jobs.set(key, job);
  return job;
}

function release(key: string, job: Job): void {
  if (state.jobs.get(key) === job) state.jobs.delete(key);
}

/** Runs the turn in the background: its outcome is its stored message, or its error. Never rejects. */
function launch(key: string, job: Job & { kind: TurnKind }, turn: () => Promise<void>): void {
  job.done = turn()
    .catch((err: unknown) => {
      // A deleted attempt has nobody to tell, and a superseded check-in has nothing to say.
      if (err instanceof AttemptNotFoundError || job.superseded.signal.aborted) return;
      state.errors.set(key, { kind: job.kind, message: err instanceof Error ? err.message : String(err) });
    })
    .finally(() => release(key, job));
}

/** The candidate says something; the interviewer's reply starts in the background (poll the state). */
export function say(slug: string, id: string, thread: Thread, text: string): Promise<ConversationState> {
  return inJobEnv(async (env) => {
    const key = jobKey(slug, id, thread);
    await openThread(slug, id, thread);
    const job = claim(key, "reply");
    let messages: ChatMessage[];
    try {
      messages = await appendMessages(slug, id, thread, [{ id: randomUUID(), role: "candidate", text: text.trim(), at: now() }]);
    } catch (err) {
      release(key, job);
      throw err;
    }
    state.errors.delete(key);
    launch(key, job, () => reply(slug, id, thread, job, env));
    return stateOf(key, messages, true);
  });
}

/**
 * The candidate picks authored clarifying question `index`: its question and answer are added at once.
 * It holds the thread while they are added, so no other turn can start in between.
 */
export async function clarify(slug: string, id: string, index: number): Promise<ConversationState> {
  const key = jobKey(slug, id, "interview");
  const { question } = await openThread(slug, id, "interview");
  const qa = Number.isInteger(index) && index >= 0 ? question.clarifyingQuestions[index] : undefined;
  if (!qa) throw new ClarificationNotFoundError(index);
  // The answer is the interviewer's turn too: it must not land in the middle of another one.
  const job = claim(key, "clarify");
  const at = now();
  const adding = appendMessages(slug, id, "interview", [
    { id: randomUUID(), role: "candidate", text: qa.question, at, kind: "clarification", clarification: index },
    { id: randomUUID(), role: "interviewer", text: qa.answer, at, kind: "clarification", clarification: index },
  ]);
  job.done = adding.then(
    () => release(key, job),
    () => release(key, job),
  );
  const messages = await adding;
  state.errors.delete(key);
  return stateOf(key, messages, true);
}

/**
 * The interviewer takes a look at the work and speaks up if it has something worth saying, in the
 * background. It never talks over the candidate's unanswered message: then it ends at once.
 */
export function startCheckIn(slug: string, id: string): Promise<ConversationState> {
  return inJobEnv(async (env) => {
    const key = jobKey(slug, id, "interview");
    await openThread(slug, id, "interview");
    const messages = await getConversation(slug, id, "interview");
    if (state.jobs.has(key)) throw new ConversationBusyError();
    if (unanswered(messages)) return stateOf(key, messages, true);
    const job = claim(key, "checkin");
    state.errors.delete(key);
    launch(key, job, () => checkIn(slug, id, job, env));
    return stateOf(key, messages, true);
  });
}

/**
 * Answers the candidate's unanswered last message again (a running check-in gives way to it, as to
 * `say`), or repeats a failed check-in.
 */
export function retry(slug: string, id: string, thread: Thread): Promise<ConversationState> {
  return inJobEnv(async (env) => {
    const key = jobKey(slug, id, thread);
    await openThread(slug, id, thread);
    const messages = await getConversation(slug, id, thread);
    let turn: () => Promise<void>;
    let job: Job & { kind: TurnKind };
    if (unanswered(messages)) {
      job = claim(key, "reply");
      turn = () => reply(slug, id, thread, job, env);
    } else if (thread === "interview" && state.errors.get(key)?.kind === "checkin") {
      job = claim(key, "checkin");
      turn = () => checkIn(slug, id, job, env);
    } else {
      throw new NothingToRetryError();
    }
    state.errors.delete(key);
    launch(key, job, turn);
    return stateOf(key, messages, true);
  });
}

/** What is drawn, readable or not ("?" notes are not part of the design). */
const liveElementCount = (elements: readonly unknown[]) => designElements(elements).length;

/**
 * The stored diagram as the prompts take it: its text (empty when nothing readable), how much is on it,
 * and the questions of the "?" notes on it (which are not part of it).
 */
async function readDiagram(slug: string, id: string): Promise<{ graphText: string; canvasElements: number; canvasQuestions: string[] }> {
  const elements = (await getScene(slug, id))?.elements ?? [];
  const graph = extractGraph(elements);
  const empty = !graph.nodes.length && !graph.edges.length && !graph.looseArrows.length && !graph.annotations.length;
  return { graphText: empty ? "" : graphToText(graph), canvasElements: liveElementCount(elements), canvasQuestions: canvasQuestions(elements) };
}

/** Everything a turn's prompt needs, read when the turn starts: the latest notes, diagram and transcript. */
async function turnContext(slug: string, id: string, thread: Thread) {
  const [attempt, question, settings, messages, diagram] = await Promise.all([
    requireAttempt(slug, id),
    getQuestion(slug),
    getSettings(),
    getConversation(slug, id, thread),
    readDiagram(slug, id),
  ]);
  if (!question) throw new AttemptNotFoundError(slug, id);
  // The work as this turn reads it, kept with the message it says (see `rememberSeenWork`).
  const work: WorkSnapshot = { notes: attempt.notes, diagram: diagram.graphText };
  return { attempt, question, settings, messages, work, ...diagram };
}

type TurnContext = Awaited<ReturnType<typeof turnContext>>;

/** What every interview turn's prompt takes from its context, besides the mode. */
const interviewTurnInput = (ctx: TurnContext) => ({
  question: ctx.question,
  notes: ctx.attempt.notes,
  graphText: ctx.graphText,
  canvasElements: ctx.canvasElements,
  elapsedSeconds: ctx.attempt.elapsedSeconds,
  messages: ctx.messages,
  revealedClarifications: ctx.attempt.revealedClarifications,
  canvasQuestions: ctx.canvasQuestions,
});

/**
 * Keeps the work the interviewer read for its interview message `messageId` (once that message is
 * stored), so the next check-in can tell what changed since. A failure only costs that: the message
 * itself is stored.
 */
async function rememberSeenWork(slug: string, id: string, messageId: string, work: WorkSnapshot): Promise<void> {
  try {
    await saveSeenWork(slug, id, { messageId, work });
  } catch (err) {
    console.warn(`interview: couldn't keep what the interviewer read for ${slug}/${id}: ${(err as Error).message}`);
  }
}

/** The interviewer's last message of its own in the interview (a reply or a check-in, not an authored answer). */
const lastOwnMessage = (messages: readonly ChatMessage[]) =>
  messages.findLast((m) => m.role === "interviewer" && m.kind !== "clarification");

/**
 * What the candidate changed since the interviewer's last message of its own, from the work kept with
 * that message. Null when that isn't known: no such message, or none kept for it (a conversation from
 * before they were kept, say).
 */
async function changesSinceLastMessage(slug: string, id: string, ctx: TurnContext) {
  const last = lastOwnMessage(ctx.messages);
  if (!last) return null;
  const seen = await getSeenWork(slug, id);
  return seen?.messageId === last.id ? workChanges(seen.work, ctx.work) : null;
}

async function reply(slug: string, id: string, thread: Thread, job: Job, env: JobEnv): Promise<void> {
  const ctx = await turnContext(slug, id, thread);
  const base = { question: ctx.question, notes: ctx.attempt.notes, graphText: ctx.graphText, canvasElements: ctx.canvasElements };
  let prompt: string;
  if (thread === "interview") {
    prompt = buildInterviewTurnPrompt({ ...interviewTurnInput(ctx), mode: "reply" });
  } else {
    const [interview, evaluation] = await Promise.all([getConversation(slug, id, "interview"), getEvaluation(slug, id)]);
    if (!evaluation) throw new ConversationClosedError("The debrief opens once the attempt is evaluated");
    prompt = buildDebriefTurnPrompt({
      ...base,
      interview,
      evaluationMarkdown: renderEvaluationMarkdown(evaluation, ctx.question),
      messages: ctx.messages,
    });
  }
  const { text } = await streamClaude({
    prompt,
    systemPrompt: buildInterviewerSystemPrompt(),
    model: ctx.settings.interviewerModel,
    cwd: await interviewerCwd(env.dataDir),
    bin: env.bin,
    timeoutMs: TURN_TIMEOUT_MS,
    onText: (soFar) => {
      job.partial = soFar;
    },
  });
  const answer = text.trim();
  if (!answer) throw new ClaudeCliError("claude returned an empty reply");
  await appendMessages(slug, id, thread, [{ id: job.messageId, role: "interviewer", text: answer, at: now() }]);
  if (thread === "interview") await rememberSeenWork(slug, id, job.messageId, ctx.work);
}

const checkInAnswerSchema = z.object({ interject: z.boolean(), message: z.string() });

/**
 * A check-in: the interviewer looks at the work and says one thing, or passes. Its last message may still
 * be waiting for an answer: then it may speak about the work done since, which the prompt lists when it
 * is known. With nothing written, changed or removed since its last message (only moved, say), it passes
 * without being asked.
 */
async function checkIn(slug: string, id: string, job: Job, env: JobEnv): Promise<void> {
  const ctx = await turnContext(slug, id, "interview");
  const changes = await changesSinceLastMessage(slug, id, ctx);
  if (changes && !hasChanges(changes)) return;
  const run = await runClaude({
    // A one-off turn, never resumed; stopped when the candidate speaks first.
    persistSession: false,
    signal: job.superseded.signal,
    prompt: buildInterviewTurnPrompt({ ...interviewTurnInput(ctx), changes, mode: "checkin" }),
    systemPrompt: buildInterviewerSystemPrompt(),
    jsonSchema: checkInJsonSchema,
    model: ctx.settings.interviewerModel,
    cwd: await interviewerCwd(env.dataDir),
    bin: env.bin,
    timeoutMs: TURN_TIMEOUT_MS,
  });
  const parsed = checkInAnswerSchema.safeParse(run.structured);
  if (!parsed.success) throw new ClaudeCliError("claude's check-in does not match the expected format");
  const message = parsed.data.message.trim();
  // Checked right before the append, with no await in between: once the candidate has spoken, it stays unsaid.
  if (!parsed.data.interject || !message || job.superseded.signal.aborted) return;
  // Only while the attempt is open (checked under the lock finishing takes): after Finish it stays unsaid.
  const stored = await appendMessages(
    slug,
    id,
    "interview",
    [{ id: job.messageId, role: "interviewer", text: message, at: now(), kind: "checkin" }],
    { ifOpen: true },
  );
  if (stored.some((m) => m.id === job.messageId)) await rememberSeenWork(slug, id, job.messageId, ctx.work);
}

/**
 * Stops the check-in running for the attempt's interview, if any: its CLI is stopped and its outcome
 * dropped. For finishing the attempt (a check-in that ends later is never stored either: see `checkIn`).
 * A reply keeps running: the candidate asked for it, so it is still stored.
 */
export function stopCheckIn(slug: string, id: string): void {
  const job = state.jobs.get(jobKey(slug, id, "interview"));
  if (job?.kind === "checkin") job.superseded.abort();
}

/** Settles once the thread's running turn, if any, has recorded its outcome. For tests. */
export function turnDone(slug: string, id: string, thread: Thread): Promise<void> {
  return state.jobs.get(jobKey(slug, id, thread))?.done ?? Promise.resolve();
}
