import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  attemptDir,
  createAttempt,
  finishAttempt,
  getAttempt,
  saveScene,
  setEvaluationSummary,
  updateAttempt,
} from "@/lib/attempts/store";
import type { Attempt, EvaluationOutcome, EvaluationSummary } from "@/lib/attempts/types";
import { appendMessages } from "@/lib/interview/store";
import type { ChatMessage } from "@/lib/interview/types";
import { saveSettings } from "@/lib/settings";
import { restoreSafeEnv } from "@/test/safe-env";
import {
  AttemptNotFinishedError,
  EvaluationConflictError,
  EvaluationRunningError,
  FollowUpGradingError,
  FollowUpNotFoundError,
  NoEvaluationError,
  getEvaluation,
  getEvaluationState,
  getFollowUps,
  startEvaluation,
  startFollowUpGrading,
} from "./runner";
import { runContext } from "./run-context";
import { DEAD_GRADING_ERROR, DEAD_RUN_ERROR, STALE_GRADING_ERROR } from "./stale";
import type { EvaluationResult, FollowUp } from "./types";

const SLUG = "url-shortener";
const fixtures = path.resolve(import.meta.dirname, "__fixtures__");
let dir: string;
let log: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "sdl-eval-"));
  log = path.join(dir, "calls.jsonl");
  process.env.DATA_DIR = dir;
  process.env.CONTENT_DIR = path.resolve(import.meta.dirname, "../content/__fixtures__/content");
  process.env.CLAUDE_BIN = path.join(fixtures, "fake-claude-ok.mjs");
  process.env.FAKE_CLAUDE_LOG = log;
});

afterEach(async () => {
  restoreSafeEnv();
  for (const k of ["CONTENT_DIR", "FAKE_CLAUDE_LOG", "FAKE_CLAUDE_MODE", "FAKE_CLAUDE_DELAY_MS", "FAKE_CLAUDE_GAP_EVIDENCE", "CLAUDE_TIMEOUT_MS"]) {
    delete process.env[k];
  }
  await fs.rm(dir, { recursive: true, force: true });
});

const component = (id: string, componentId: string, label: string) => [
  { id, type: "rectangle", x: 0, y: 0, width: 180, height: 72, customData: { componentId } },
  { id: `${id}-label`, type: "text", containerId: id, text: label, originalText: label },
];

const defaultElements = [
  ...component("api", "app-server", "Shortener API"),
  ...component("redis", "cache", "Redis"),
  { id: "arrow", type: "arrow", startBinding: { elementId: "api" }, endBinding: { elementId: "redis" }, endArrowhead: "arrow" },
];

/** A finished attempt with notes and, unless `elements` is null, a scene. */
async function finishedAttempt(opts: { elements?: unknown[] | null } = {}): Promise<Attempt> {
  const a = await createAttempt(SLUG);
  await updateAttempt(SLUG, a.id, { notes: { requirements: "Shorten URLs and redirect fast." }, revealedClarifications: [0, 2] });
  if (opts.elements !== null) {
    await saveScene(SLUG, a.id, { elements: opts.elements ?? defaultElements, appState: {}, files: {} });
  }
  return finishAttempt(SLUG, a.id, 1500);
}

async function evaluatedAttempt(): Promise<Attempt> {
  const a = await finishedAttempt();
  await startEvaluation(SLUG, a.id);
  expect((await settled(a.id)).status).toBe("done");
  return a;
}

async function settled(id: string): Promise<EvaluationSummary> {
  return vi.waitFor(
    async () => {
      const summary = (await getAttempt(SLUG, id))?.evaluation;
      if (!summary || summary.status === "running") throw new Error("still running");
      return summary;
    },
    { timeout: 10_000, interval: 25 },
  );
}

async function calls(): Promise<{ args: string[]; cwd: string; prompt: string }[]> {
  const raw = await fs.readFile(log, "utf8");
  return raw.trim().split("\n").map((line) => JSON.parse(line));
}

const readJson = async <T>(file: string): Promise<T> => JSON.parse(await fs.readFile(file, "utf8"));

/** The follow-up once its grading has ended (graded or failed), read back as the page polls for it. */
async function gradingEnded(id: string, index: number): Promise<FollowUp> {
  return vi.waitFor(
    async () => {
      const followUp = (await getFollowUps(SLUG, id)).find((f) => f.index === index);
      if (!followUp || followUp.grading?.status === "running") throw new Error("still grading");
      return followUp;
    },
    { timeout: 10_000, interval: 25 },
  );
}

/** Submits an answer and waits for its grading to end. */
async function answered(id: string, index: number, answer: string): Promise<FollowUp> {
  await startFollowUpGrading(SLUG, id, index, answer);
  return gradingEnded(id, index);
}

/** Warnings from this module, not the content loader (which skips the fixture's broken question). */
const evaluatorWarnings = (warn: { mock: { calls: unknown[][] } }) =>
  warn.mock.calls.filter(([message]) => String(message).startsWith("evaluation:"));

describe("startEvaluation", () => {
  it("keeps the CLI session of an evaluation and of its follow-up grading, which resumes it", async () => {
    const a = await evaluatedAttempt();
    await answered(a.id, 0, "Shard by link id.");
    const [evaluation, grading] = await calls();
    expect(evaluation.args).not.toContain("--no-session-persistence");
    expect(grading.args).toEqual(expect.arrayContaining(["--resume", "fake-session-1"]));
    expect(grading.args).not.toContain("--no-session-persistence");
  });

  it("runs the CLI in the background and saves the result, its Markdown and the follow-ups", async () => {
    await saveSettings({ evaluatorModel: "sonnet" });
    const a = await finishedAttempt();

    const started = await startEvaluation(SLUG, a.id);
    expect(started.status).toBe("running");
    expect((await getAttempt(SLUG, a.id))?.evaluation?.status).toBe("running");

    const summary = await settled(a.id);
    expect(summary).toMatchObject({ status: "done", score: 46, verdict: "hire", model: "sonnet" });
    expect(summary.finishedAt).toBeDefined();

    const dirOf = attemptDir(SLUG, a.id);
    const result = await readJson<EvaluationResult>(path.join(dirOf, "evaluation.json"));
    expect(result).toMatchObject({ score: 46, model: "sonnet", sessionId: "fake-session-1", verdict: "hire" });
    expect(result.keyPoints.map((k) => k.id)).toEqual(["point-1", "point-2", "point-3", "point-4", "point-5", "point-6"]);
    // The fake quotes "Redis" (drawn in the diagram) for covered points and paraphrases partial ones.
    expect(result.keyPoints.map((k) => [k.evidence, k.verbatim])).toEqual([
      ["Redis", true],
      ["Notes on point-2", false],
      ["", undefined],
      ["Redis", true],
      ["Notes on point-5", false],
      ["", undefined],
    ]);
    expect(result.gaps[0]).toMatchObject({ keyPoint: "point-2", evidence: "shorten urls and redirect", verbatim: true });
    expect(result.beyondTheBar).toEqual([{ title: "Shard sizing", detail: "Reference-only arithmetic." }]);
    // The fake backs two of the first dimension's shortcomings (a key point id, a gap title) and not the
    // third (a beyond-the-bar title): that one is dropped and recorded.
    expect(result.dimensions[0].shortcomings).toEqual([
      { what: "No read replicas", basis: "point-2", basisLabel: "Key point: Point 2" },
      { what: "Single database", basis: "No replication", basisLabel: "Gap: No replication" },
    ]);
    expect(result.unbackedShortcomings).toEqual([
      { dimension: "requirements", what: "No shard sizing", basis: "Shard sizing" },
    ]);
    // The fake scores 1, 2, 3, 4, 1, 2, 3 and lists shortcomings only for the first dimension.
    expect(result.unexplainedScores).toEqual([
      { dimension: "estimation", score: 2 },
      { dimension: "api-data-model", score: 3 },
      { dimension: "scalability", score: 1 },
      { dimension: "reliability", score: 2 },
      { dimension: "tradeoffs", score: 3 },
    ]);
    expect(await getEvaluation(SLUG, a.id)).toEqual(result);

    const md = await fs.readFile(path.join(dirOf, "evaluation.md"), "utf8");
    expect(md).toContain("Design a URL Shortener");
    expect(md).toContain("46/100");
    expect(md).toContain("You wrote: “shorten urls and redirect”");
    expect(md).toContain("Interviewer's paraphrase: Notes on point-2");
    expect(md).toContain("## Beyond the bar");
    expect(md).toContain("No read replicas (Key point: Point 2); Single database (Gap: No replication)");
    expect(md).not.toContain("No shard sizing");
    expect(md).not.toMatch(/unexplained|unbacked/i);

    const followUps = await readJson<{ sessionId: string; followUps: FollowUp[] }>(path.join(dirOf, "followups.json"));
    expect(followUps).toEqual({
      sessionId: "fake-session-1",
      followUps: result.followUpQuestions.map((question, index) => ({ index, question })),
    });

    const [call] = await calls();
    expect(call.cwd).toBe(await fs.realpath(path.join(dir, ".evaluator")));
    expect(call.args).toContain("--system-prompt");
    expect(call.args[call.args.indexOf("--model") + 1]).toBe("sonnet");
    expect(call.prompt).toContain("[Cache] Redis");
    expect(call.prompt).toContain("Shortener API → Redis");
    expect(call.prompt).toContain("Shorten URLs and redirect fast.");
    expect(call.prompt).toContain("2 of 5");
  });

  it("evaluates the notes alone when nothing readable was drawn, and says so", async () => {
    const a = await finishedAttempt({ elements: null });
    await startEvaluation(SLUG, a.id);
    expect((await settled(a.id)).status).toBe("done");
    const prompt = (await calls())[0].prompt;
    expect(prompt).toContain("nothing that could be read as components, connections or text");
    expect(prompt).not.toContain("could not be read");
  });

  it("mentions unreadable drawing (freehand, images) instead of claiming the canvas is empty", async () => {
    const a = await finishedAttempt({
      elements: [
        { id: "pen", type: "freedraw", points: [[0, 0], [10, 10]] },
        { id: "img", type: "image", fileId: "f1" },
        { id: "gone", type: "freedraw", isDeleted: true },
      ],
    });
    await startEvaluation(SLUG, a.id);
    expect((await settled(a.id)).status).toBe("done");
    expect((await calls())[0].prompt).toMatch(/2 elements[^.]*could not be read/);
  });

  it("records the model on the running summary, and the run keeps it when the settings change meanwhile", async () => {
    await saveSettings({ evaluatorModel: "sonnet" });
    const a = await finishedAttempt();
    const started = await startEvaluation(SLUG, a.id);
    expect(started.model).toBe("sonnet");
    expect((await getAttempt(SLUG, a.id))?.evaluation).toMatchObject({ status: "running", model: "sonnet" });

    await saveSettings({ evaluatorModel: "fable" });
    expect(await settled(a.id)).toMatchObject({ status: "done", model: "sonnet" });
    expect(await getEvaluation(SLUG, a.id)).toMatchObject({ model: "sonnet" });
    const [call] = await calls();
    expect(call.args[call.args.indexOf("--model") + 1]).toBe("sonnet");
  });

  it("overrides score, model and session id the model tries to supply", async () => {
    process.env.FAKE_CLAUDE_MODE = "extra";
    const a = await finishedAttempt();
    await startEvaluation(SLUG, a.id);
    expect(await settled(a.id)).toMatchObject({ status: "done", score: 46, model: "opus" });
    expect(await getEvaluation(SLUG, a.id)).toMatchObject({ score: 46, model: "opus", sessionId: "fake-session-1" });
  });

  it("records a timeout as an error that can be retried", async () => {
    process.env.CLAUDE_BIN = path.join(fixtures, "fake-claude-slow.mjs");
    process.env.CLAUDE_TIMEOUT_MS = "200";
    const a = await finishedAttempt();
    await startEvaluation(SLUG, a.id);
    const failed = await settled(a.id);
    // The model that ran is kept, so the advice can name it.
    expect(failed).toMatchObject({ status: "error", error: expect.stringMatching(/timed out/), model: "opus" });

    process.env.CLAUDE_BIN = path.join(fixtures, "fake-claude-ok.mjs");
    delete process.env.CLAUDE_TIMEOUT_MS;
    await startEvaluation(SLUG, a.id);
    expect((await settled(a.id)).status).toBe("done");
  });

  it("is refused while a follow-up answer is being graded", async () => {
    const a = await evaluatedAttempt();
    process.env.FAKE_CLAUDE_DELAY_MS = "400";
    await startFollowUpGrading(SLUG, a.id, 0, "An answer.");
    await expect(startEvaluation(SLUG, a.id)).rejects.toBeInstanceOf(EvaluationConflictError);
    expect((await gradingEnded(a.id, 0)).grade).toBeDefined();
    delete process.env.FAKE_CLAUDE_DELAY_MS;
    await startEvaluation(SLUG, a.id);
    expect((await settled(a.id)).status).toBe("done");
  });

  it("treats a corrupt or hand-edited evaluation.json as absent", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const a = await evaluatedAttempt();
    const file = path.join(attemptDir(SLUG, a.id), "evaluation.json");
    await fs.writeFile(file, JSON.stringify({ summary: "edited", score: "high" }));
    expect(await getEvaluation(SLUG, a.id)).toBeNull();
    expect((await getEvaluationState(SLUG, a.id)).result).toBeUndefined();
    await fs.writeFile(file, "{");
    expect(await getEvaluation(SLUG, a.id)).toBeNull();
    expect(evaluatorWarnings(warn)).toHaveLength(3);
  });

  it("writes the feedback language into the system prompt", async () => {
    await saveSettings({ feedbackLanguage: "tr" });
    const a = await finishedAttempt();
    await startEvaluation(SLUG, a.id);
    await settled(a.id);
    const { args } = (await calls())[0];
    expect(args[args.indexOf("--system-prompt") + 1]).toMatch(/Turkish/);
  });

  it("records a readable error when the CLI prints non-JSON, and can be retried", async () => {
    process.env.CLAUDE_BIN = path.join(fixtures, "fake-claude-bad.mjs");
    const a = await finishedAttempt();
    await startEvaluation(SLUG, a.id);
    const failed = await settled(a.id);
    expect(failed.status).toBe("error");
    expect(failed.error).toMatch(/non-JSON/);
    expect(await getEvaluation(SLUG, a.id)).toBeNull();

    process.env.CLAUDE_BIN = path.join(fixtures, "fake-claude-ok.mjs");
    await startEvaluation(SLUG, a.id);
    expect((await settled(a.id)).status).toBe("done");
  });

  it("records an error, without throwing, when the structured output does not match the schema", async () => {
    process.env.FAKE_CLAUDE_MODE = "invalid";
    const a = await finishedAttempt();
    await startEvaluation(SLUG, a.id);
    const failed = await settled(a.id);
    expect(failed.status).toBe("error");
    expect(failed.error).toMatch(/does not match/);
  });

  it("rejects a second start while one is running", async () => {
    process.env.FAKE_CLAUDE_DELAY_MS = "400";
    const a = await finishedAttempt();
    await startEvaluation(SLUG, a.id);
    await expect(startEvaluation(SLUG, a.id)).rejects.toBeInstanceOf(EvaluationRunningError);
    expect((await settled(a.id)).status).toBe("done");
  });

  it("rejects two concurrent starts but runs one", async () => {
    const a = await finishedAttempt();
    const results = await Promise.allSettled([startEvaluation(SLUG, a.id), startEvaluation(SLUG, a.id)]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    await settled(a.id);
    expect(await calls()).toHaveLength(1);
  });

  it("treats a running summary without a job in this process as dead at once (the server restarted)", async () => {
    const a = await evaluatedAttempt();
    const previous = await getAttempt(SLUG, a.id);
    const startedAt = new Date().toISOString();
    const last: EvaluationOutcome = { score: 46, verdict: "hire", model: "opus", finishedAt: previous!.evaluation!.finishedAt! };
    await setEvaluationSummary(SLUG, a.id, { status: "running", startedAt, bootId: "an-earlier-server", last });

    expect((await getEvaluationState(SLUG, a.id)).summary).toEqual({
      status: "error",
      startedAt,
      bootId: "an-earlier-server",
      last,
      error: DEAD_RUN_ERROR,
    });
    // Follow-ups of the last result can be answered, and the evaluation can run again.
    expect((await answered(a.id, 0, "An answer.")).grade).toBeDefined();
    await startEvaluation(SLUG, a.id);
    expect((await settled(a.id)).status).toBe("done");
  });

  it("stamps this server process on a running summary", async () => {
    process.env.FAKE_CLAUDE_DELAY_MS = "200";
    const a = await finishedAttempt();
    const started = await startEvaluation(SLUG, a.id);
    expect(started.bootId).toBe(runContext().bootId);
    expect((await getEvaluationState(SLUG, a.id)).summary).toMatchObject({ status: "running", bootId: started.bootId });
    await settled(a.id);
  });

  it("keeps the last successful outcome on a re-run while it runs and after it fails", async () => {
    const a = await evaluatedAttempt();
    const first = (await getAttempt(SLUG, a.id))!.evaluation!;
    const last = { score: first.score, verdict: first.verdict, model: first.model, finishedAt: first.finishedAt };

    process.env.CLAUDE_BIN = path.join(fixtures, "fake-claude-bad.mjs");
    expect(await startEvaluation(SLUG, a.id)).toMatchObject({ status: "running", last });
    const failed = await settled(a.id);
    expect(failed).toMatchObject({ status: "error", last });

    // A second failure still carries the same outcome; a success replaces it.
    await startEvaluation(SLUG, a.id);
    expect(await settled(a.id)).toMatchObject({ status: "error", last });
    process.env.CLAUDE_BIN = path.join(fixtures, "fake-claude-ok.mjs");
    await startEvaluation(SLUG, a.id);
    const done = await settled(a.id);
    expect(done.status).toBe("done");
    expect(done.last).toBeUndefined();
  });

  it("only evaluates finished attempts", async () => {
    const a = await createAttempt(SLUG);
    await expect(startEvaluation(SLUG, a.id)).rejects.toBeInstanceOf(AttemptNotFinishedError);
  });
});

describe("startEvaluation with the conversation", () => {
  const at = "2026-12-19T10:00:00.000Z";
  const msg = (id: string, role: ChatMessage["role"], text: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({
    id,
    role,
    text,
    at,
    ...extra,
  });
  const SAID = "I'd hash the long URL with a salt and retry on a collision: no counter to coordinate.";
  const DISPUTE = "The evaluation says collisions are unhandled, but I said salt and retry in the interview.";
  const interview = [
    msg("1", "candidate", "Do links expire?", { kind: "clarification", clarification: 3 }),
    msg("2", "interviewer", "Not by default.", { kind: "clarification", clarification: 3 }),
    msg("3", "candidate", SAID),
    msg("4", "interviewer", "Fair. What happens on a hot link?"),
  ];
  const debrief = [msg("d1", "candidate", DISPUTE), msg("d2", "interviewer", "You did say that; it should count.")];

  it("gives the evaluator the interview and, once there is one, the debrief", async () => {
    const a = await finishedAttempt();
    await appendMessages(SLUG, a.id, "interview", interview);
    await startEvaluation(SLUG, a.id);
    expect((await settled(a.id)).status).toBe("done");
    const first = (await calls())[0].prompt;
    expect(first).toContain(`<candidate_message>\n${SAID}\n</candidate_message>`);
    expect(first).toContain("Fair. What happens on a hot link?");
    // Revealed 0 and 2, picked 3 in the conversation.
    expect(first).toContain("Clarifying questions the candidate asked: 3 of 5.");
    expect(first).not.toContain("# Debrief after the previous evaluation");

    await appendMessages(SLUG, a.id, "debrief", debrief);
    await startEvaluation(SLUG, a.id);
    expect((await settled(a.id)).status).toBe("done");
    const second = (await calls())[1].prompt;
    expect(second).toContain(`<candidate_message>\n${SAID}\n</candidate_message>`);
    expect(second).toContain("# Debrief after the previous evaluation");
    expect(second).toContain(`<candidate_message>\n${DISPUTE}\n</candidate_message>`);
    expect(second).toContain("You did say that; it should count.");
  });

  it("takes a quote of the candidate's interview message as theirs, never one of the debrief", async () => {
    const a = await finishedAttempt();
    await appendMessages(SLUG, a.id, "interview", interview);
    await appendMessages(SLUG, a.id, "debrief", debrief);
    process.env.FAKE_CLAUDE_GAP_EVIDENCE = "hash the long URL with a salt and retry on a collision";
    await startEvaluation(SLUG, a.id);
    expect((await settled(a.id)).status).toBe("done");
    // Found only in what they said: shown as "You said:", so the source is saved with the result.
    expect((await getEvaluation(SLUG, a.id))?.gaps[0]).toMatchObject({ verbatim: true, quotedFrom: "said" });

    process.env.FAKE_CLAUDE_GAP_EVIDENCE = "collisions are unhandled, but I said salt and retry";
    await startEvaluation(SLUG, a.id);
    expect((await settled(a.id)).status).toBe("done");
    const fromDebrief = (await getEvaluation(SLUG, a.id))?.gaps[0];
    expect(fromDebrief).toMatchObject({ verbatim: false });
    expect(fromDebrief).not.toHaveProperty("quotedFrom");

    // A quote of the notes is written, conversation or not.
    delete process.env.FAKE_CLAUDE_GAP_EVIDENCE;
    await startEvaluation(SLUG, a.id);
    expect((await settled(a.id)).status).toBe("done");
    expect((await getEvaluation(SLUG, a.id))?.gaps[0]).toMatchObject({ verbatim: true, quotedFrom: "written" });
  });

  it("grades without the conversation when interview.json can't be read, with a warning", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const a = await finishedAttempt();
    await fs.writeFile(path.join(attemptDir(SLUG, a.id), "interview.json"), "{ not json");
    await startEvaluation(SLUG, a.id);
    expect((await settled(a.id)).status).toBe("done");
    expect((await calls())[0].prompt).not.toContain("# Interview conversation");
    expect(evaluatorWarnings(warn).join("\n")).toMatch(/interview\.json/);
    // Recorded with the result, so the review can say that the evaluation went without it.
    expect((await getEvaluation(SLUG, a.id))?.unreadableThreads).toEqual(["interview"]);
    expect(await fs.readFile(path.join(attemptDir(SLUG, a.id), "evaluation.md"), "utf8")).toContain(
      "The interview conversation couldn't be read, so this evaluation didn't include it.",
    );
    warn.mockRestore();
  });

  it("tells the evaluator, and the follow-ups after it, that the conversation is part of one answer", async () => {
    const systemPrompt = ({ args }: { args: string[] }) => args[args.indexOf("--system-prompt") + 1];
    const without = await finishedAttempt();
    await startEvaluation(SLUG, without.id);
    expect((await settled(without.id)).status).toBe("done");
    expect(systemPrompt((await calls())[0])).not.toMatch(/as one answer/);

    const a = await finishedAttempt();
    await appendMessages(SLUG, a.id, "interview", interview);
    await startEvaluation(SLUG, a.id);
    expect((await settled(a.id)).status).toBe("done");
    expect(systemPrompt((await calls())[1])).toMatch(/as one answer: what they said in the interview conversation/);
    await startFollowUpGrading(SLUG, a.id, 1, "Serve stale entries and fall back to the database.");
    await gradingEnded(a.id, 1);
    expect(systemPrompt((await calls())[2])).toMatch(/as one answer: what they said in the interview conversation/);
  });

  it("names the candidate's message blocks to the evaluator only when the prompt has some (v1 prompts stay as they were)", async () => {
    const systemPrompt = ({ args }: { args: string[] }) => args[args.indexOf("--system-prompt") + 1];
    const plain = await finishedAttempt();
    await startEvaluation(SLUG, plain.id);
    expect((await settled(plain.id)).status).toBe("done");
    expect(systemPrompt((await calls())[0])).not.toContain("<candidate_message>");

    // Only a debrief (nothing was said in the interview): its blocks are the candidate's too.
    const debriefOnly = await finishedAttempt();
    await appendMessages(SLUG, debriefOnly.id, "debrief", debrief);
    await startEvaluation(SLUG, debriefOnly.id);
    expect((await settled(debriefOnly.id)).status).toBe("done");
    expect(systemPrompt((await calls())[1])).toContain("<candidate_message>");
  });

  it("records that it graded an interview, so “found nothing” says where it looked", async () => {
    const plain = await finishedAttempt();
    await startEvaluation(SLUG, plain.id);
    expect((await settled(plain.id)).status).toBe("done");
    expect(await getEvaluation(SLUG, plain.id)).not.toHaveProperty("gradedInterview");

    const a = await finishedAttempt();
    await appendMessages(SLUG, a.id, "interview", interview);
    await startEvaluation(SLUG, a.id);
    expect((await settled(a.id)).status).toBe("done");
    expect((await getEvaluation(SLUG, a.id))?.gradedInterview).toBe(true);
  });

  it("asks which key points came after the interviewer's prompt only with an interview, and keeps the answer", async () => {
    const jsonSchema = ({ args }: { args: string[] }) => args[args.indexOf("--json-schema") + 1];
    const plain = await finishedAttempt();
    await startEvaluation(SLUG, plain.id);
    expect((await settled(plain.id)).status).toBe("done");
    expect(jsonSchema((await calls())[0])).not.toContain('"prompted"');
    expect((await getEvaluation(SLUG, plain.id))?.keyPoints.some((k) => "prompted" in k)).toBe(false);

    const a = await finishedAttempt();
    await appendMessages(SLUG, a.id, "interview", interview);
    await startEvaluation(SLUG, a.id);
    expect((await settled(a.id)).status).toBe("done");
    expect(JSON.parse(jsonSchema((await calls())[1])).properties.keyPoints.items.required).toContain("prompted");
    // The fake marks the first key point (covered) as prompted.
    const keyPoints = (await getEvaluation(SLUG, a.id))?.keyPoints ?? [];
    expect(keyPoints.map((k) => k.prompted)).toEqual(keyPoints.map((_, i) => i === 0));
    expect(await fs.readFile(path.join(attemptDir(SLUG, a.id), "evaluation.md"), "utf8")).toContain("Covered (after a prompt)");
  });

  it("records no unread thread when every thread could be read, or there is none", async () => {
    const a = await finishedAttempt();
    await appendMessages(SLUG, a.id, "interview", interview);
    await startEvaluation(SLUG, a.id);
    expect((await settled(a.id)).status).toBe("done");
    expect(await getEvaluation(SLUG, a.id)).not.toHaveProperty("unreadableThreads");
  });
});

describe("startFollowUpGrading", () => {
  it("grades the answer in the background, in the evaluation's session, and saves it; answering again overwrites", async () => {
    const a = await evaluatedAttempt();

    const started = await startFollowUpGrading(SLUG, a.id, 1, "Serve stale entries and fall back to the database.");
    expect(started).toMatchObject({
      index: 1,
      question: "What happens when the cache fails?",
      grading: {
        status: "running",
        answer: "Serve stale entries and fall back to the database.",
        startedAt: expect.any(String),
        bootId: runContext().bootId,
      },
    });
    expect(started.grade).toBeUndefined();

    const graded = await gradingEnded(a.id, 1);
    expect(graded).toMatchObject({
      index: 1,
      question: "What happens when the cache fails?",
      answer: "Serve stale entries and fall back to the database.",
      grade: { score: 3, idealAnswer: "Shard the hot key and cache it." },
    });
    expect(graded.answeredAt).toBeDefined();
    expect(graded.grading).toBeUndefined();

    const call = (await calls())[1];
    expect(call.args[call.args.indexOf("--resume") + 1]).toBe("fake-session-1");
    expect(call.args).toContain("--system-prompt");
    expect(call.prompt).toContain("What happens when the cache fails?");
    expect(call.prompt).toContain("Serve stale entries");

    await answered(a.id, 1, "Second try.");
    const followUps = await getFollowUps(SLUG, a.id);
    expect(followUps).toHaveLength(3);
    expect(followUps[1].answer).toBe("Second try.");
    expect(followUps[0].answer).toBeUndefined();
  });

  it("records the grading in followups.json, so a reloaded page reads it back", async () => {
    const a = await evaluatedAttempt();
    process.env.FAKE_CLAUDE_DELAY_MS = "400";
    const started = await startFollowUpGrading(SLUG, a.id, 0, "Consistent hashing.");
    const file = path.join(attemptDir(SLUG, a.id), "followups.json");
    const stored = await readJson<{ followUps: FollowUp[] }>(file);
    expect(stored.followUps[0].grading).toEqual(started.grading);
    expect((await getFollowUps(SLUG, a.id))[0].grading).toMatchObject({ status: "running", answer: "Consistent hashing." });
    await gradingEnded(a.id, 0);
  });

  it("refuses a second submit of the same follow-up while it is graded, without another CLI call", async () => {
    const a = await evaluatedAttempt();
    process.env.FAKE_CLAUDE_DELAY_MS = "400";
    await startFollowUpGrading(SLUG, a.id, 0, "First.");
    await expect(startFollowUpGrading(SLUG, a.id, 0, "First.")).rejects.toBeInstanceOf(FollowUpGradingError);
    await expect(startFollowUpGrading(SLUG, a.id, 0, "Other.")).rejects.toBeInstanceOf(EvaluationConflictError);
    expect((await gradingEnded(a.id, 0)).answer).toBe("First.");
    // The evaluation and one grading.
    expect(await calls()).toHaveLength(2);
  });

  it("refuses one of two submits of the same follow-up sent at once", async () => {
    const a = await evaluatedAttempt();
    const results = await Promise.allSettled([
      startFollowUpGrading(SLUG, a.id, 2, "TTL."),
      startFollowUpGrading(SLUG, a.id, 2, "TTL."),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    await gradingEnded(a.id, 2);
    expect(await calls()).toHaveLength(2);
  });

  it("grades answers to different follow-ups submitted together, one after the other", async () => {
    const a = await evaluatedAttempt();
    process.env.FAKE_CLAUDE_DELAY_MS = "200";
    await startFollowUpGrading(SLUG, a.id, 0, "Zero.");
    await startFollowUpGrading(SLUG, a.id, 2, "Two.");
    expect((await gradingEnded(a.id, 0)).answer).toBe("Zero.");
    expect((await gradingEnded(a.id, 2)).answer).toBe("Two.");
    expect((await getFollowUps(SLUG, a.id)).filter((f) => f.grade)).toHaveLength(2);
  });

  it("rejects an unknown index and an attempt without an evaluation", async () => {
    const a = await finishedAttempt();
    await expect(startFollowUpGrading(SLUG, a.id, 0, "x")).rejects.toBeInstanceOf(NoEvaluationError);
    expect(await getFollowUps(SLUG, a.id)).toEqual([]);
    await startEvaluation(SLUG, a.id);
    await settled(a.id);
    await expect(startFollowUpGrading(SLUG, a.id, 7, "x")).rejects.toBeInstanceOf(FollowUpNotFoundError);
  });

  it("is refused while the evaluation runs again", async () => {
    const a = await evaluatedAttempt();
    process.env.FAKE_CLAUDE_DELAY_MS = "300";
    await startEvaluation(SLUG, a.id);
    await expect(startFollowUpGrading(SLUG, a.id, 0, "x")).rejects.toBeInstanceOf(EvaluationRunningError);
    await settled(a.id);
  });

  it("records a failed grading with the CLI's reason and keeps the answer, unanswered, to try again", async () => {
    const a = await evaluatedAttempt();
    process.env.FAKE_CLAUDE_MODE = "error";
    const failed = await answered(a.id, 0, "My answer.");
    expect(failed.answer).toBeUndefined();
    expect(failed.grade).toBeUndefined();
    expect(failed.grading).toMatchObject({ status: "error", answer: "My answer.", error: expect.stringMatching(/login/) });
    expect(failed.grading?.finishedAt).toBeDefined();

    delete process.env.FAKE_CLAUDE_MODE;
    const graded = await answered(a.id, 0, "My answer.");
    expect(graded.grade).toBeDefined();
    expect(graded.grading).toBeUndefined();
  });

  it("records a timeout as a failed grading", async () => {
    const a = await evaluatedAttempt();
    process.env.CLAUDE_BIN = path.join(fixtures, "fake-claude-slow.mjs");
    process.env.CLAUDE_TIMEOUT_MS = "200";
    const failed = await answered(a.id, 1, "Retry with backoff.");
    expect(failed.grading).toMatchObject({ status: "error", error: expect.stringMatching(/timed out/) });
  });

  it("keeps the previous grade while a new answer is graded, and after that grading fails", async () => {
    const a = await evaluatedAttempt();
    const first = await answered(a.id, 1, "First answer.");
    process.env.FAKE_CLAUDE_MODE = "error";
    const started = await startFollowUpGrading(SLUG, a.id, 1, "Better answer.");
    expect(started).toMatchObject({ answer: "First answer.", grade: first.grade, grading: { status: "running" } });
    const failed = await gradingEnded(a.id, 1);
    expect(failed).toMatchObject({
      answer: "First answer.",
      grade: first.grade,
      answeredAt: first.answeredAt,
      grading: { status: "error", answer: "Better answer." },
    });
  });

  it("reads a grading started by an earlier server as failed at once, and lets it be retried", async () => {
    const a = await evaluatedAttempt();
    const file = path.join(attemptDir(SLUG, a.id), "followups.json");
    const stored = await readJson<{ sessionId: string; followUps: FollowUp[] }>(file);
    const grading = { status: "running", answer: "Lost.", startedAt: new Date().toISOString(), bootId: "an-earlier-server" };
    stored.followUps[0] = { ...stored.followUps[0], grading } as FollowUp;
    await fs.writeFile(file, JSON.stringify(stored));

    expect((await getFollowUps(SLUG, a.id))[0].grading).toEqual({ ...grading, status: "error", error: DEAD_GRADING_ERROR });
    expect((await answered(a.id, 0, "Lost.")).grade).toBeDefined();
  });

  it("reads a grading of this server with no job left as failed (it could not record its end)", async () => {
    const a = await evaluatedAttempt();
    const file = path.join(attemptDir(SLUG, a.id), "followups.json");
    const stored = await readJson<{ sessionId: string; followUps: FollowUp[] }>(file);
    const grading = { status: "running", answer: "Stuck.", startedAt: new Date().toISOString(), bootId: runContext().bootId };
    stored.followUps[2] = { ...stored.followUps[2], grading } as FollowUp;
    await fs.writeFile(file, JSON.stringify(stored));

    expect((await getFollowUps(SLUG, a.id))[2].grading).toEqual({ ...grading, status: "error", error: STALE_GRADING_ERROR });
    expect((await answered(a.id, 2, "Stuck.")).grade).toBeDefined();
  });
});

describe("followups.json", () => {
  const fresh = ["How would you handle a hot key?", "What happens when the cache fails?", "How do you expire links?"];

  it("is rebuilt from the evaluation when it belongs to another session (a crash between writes)", async () => {
    const a = await evaluatedAttempt();
    await answered(a.id, 0, "An answer.");
    const file = path.join(attemptDir(SLUG, a.id), "followups.json");
    const stored = await readJson<{ sessionId: string; followUps: FollowUp[] }>(file);
    await fs.writeFile(file, JSON.stringify({ ...stored, sessionId: "an-older-session" }));

    const followUps = await getFollowUps(SLUG, a.id);
    expect(followUps.map((f) => f.question)).toEqual(fresh);
    expect(followUps[0].answer).toBeUndefined();
  });

  it("is rebuilt when corrupt or hand-edited, with a warning, and never throws", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const a = await evaluatedAttempt();
    const file = path.join(attemptDir(SLUG, a.id), "followups.json");
    for (const content of ["{", JSON.stringify([{ index: 0, question: "Old format?" }]), JSON.stringify({ sessionId: 1 })]) {
      await fs.writeFile(file, content);
      expect((await getFollowUps(SLUG, a.id)).map((f) => f.question)).toEqual(fresh);
    }
    expect(evaluatorWarnings(warn)).toHaveLength(3);
    expect((await answered(a.id, 2, "TTL.")).answer).toBe("TTL.");
  });
});
