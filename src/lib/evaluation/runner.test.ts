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
import type { Attempt, EvaluationSummary } from "@/lib/attempts/types";
import { saveSettings } from "@/lib/settings";
import {
  AttemptNotFinishedError,
  EvaluationRunningError,
  FollowUpNotFoundError,
  NoEvaluationError,
  answerFollowUp,
  getEvaluation,
  getEvaluationState,
  getFollowUps,
  startEvaluation,
} from "./runner";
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
  for (const k of ["DATA_DIR", "CONTENT_DIR", "CLAUDE_BIN", "FAKE_CLAUDE_LOG", "FAKE_CLAUDE_MODE", "FAKE_CLAUDE_DELAY_MS"]) {
    delete process.env[k];
  }
  await fs.rm(dir, { recursive: true, force: true });
});

const component = (id: string, componentId: string, label: string) => [
  { id, type: "rectangle", x: 0, y: 0, width: 180, height: 72, customData: { componentId } },
  { id: `${id}-label`, type: "text", containerId: id, text: label, originalText: label },
];

async function finishedAttempt(opts: { scene?: boolean } = {}): Promise<Attempt> {
  const a = await createAttempt(SLUG);
  await updateAttempt(SLUG, a.id, { notes: { requirements: "Shorten URLs and redirect fast." }, revealedClarifications: [0, 2] });
  if (opts.scene !== false) {
    await saveScene(SLUG, a.id, {
      elements: [
        ...component("api", "app-server", "Shortener API"),
        ...component("redis", "cache", "Redis"),
        { id: "arrow", type: "arrow", startBinding: { elementId: "api" }, endBinding: { elementId: "redis" }, endArrowhead: "arrow" },
      ],
      appState: {},
      files: {},
    });
  }
  return finishAttempt(SLUG, a.id, 1500);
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

describe("startEvaluation", () => {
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
    expect(await getEvaluation(SLUG, a.id)).toEqual(result);

    const md = await fs.readFile(path.join(dirOf, "evaluation.md"), "utf8");
    expect(md).toContain("Design a URL Shortener");
    expect(md).toContain("46/100");

    const followUps = await readJson<FollowUp[]>(path.join(dirOf, "followups.json"));
    expect(followUps).toEqual(result.followUpQuestions.map((question, index) => ({ index, question })));

    const [call] = await calls();
    expect(call.cwd).toBe(await fs.realpath(path.join(dir, ".evaluator")));
    expect(call.args).toContain("--system-prompt");
    expect(call.args[call.args.indexOf("--model") + 1]).toBe("sonnet");
    expect(call.prompt).toContain("[Cache] Redis");
    expect(call.prompt).toContain("Shortener API → Redis");
    expect(call.prompt).toContain("Shorten URLs and redirect fast.");
    expect(call.prompt).toContain("2 of 5");
  });

  it("evaluates the notes alone when nothing was drawn, and says so", async () => {
    const a = await finishedAttempt({ scene: false });
    await startEvaluation(SLUG, a.id);
    expect((await settled(a.id)).status).toBe("done");
    expect((await calls())[0].prompt).toContain("The candidate drew nothing on the canvas");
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

  it("records an error when the structured output does not match the schema", async () => {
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

  it("treats a running summary older than 10 minutes as stale", async () => {
    const a = await finishedAttempt();
    const startedAt = new Date(Date.now() - 11 * 60_000).toISOString();
    await setEvaluationSummary(SLUG, a.id, { status: "running", startedAt });
    expect((await getEvaluationState(SLUG, a.id)).summary).toMatchObject({ status: "error", startedAt });
    await startEvaluation(SLUG, a.id);
    expect((await settled(a.id)).status).toBe("done");
  });

  it("only evaluates finished attempts", async () => {
    const a = await createAttempt(SLUG);
    await expect(startEvaluation(SLUG, a.id)).rejects.toBeInstanceOf(AttemptNotFinishedError);
  });
});

describe("answerFollowUp", () => {
  it("grades the answer in the evaluation's session and saves it; answering again overwrites", async () => {
    const a = await finishedAttempt();
    await startEvaluation(SLUG, a.id);
    await settled(a.id);

    const graded = await answerFollowUp(SLUG, a.id, 1, "Serve stale entries and fall back to the database.");
    expect(graded).toMatchObject({
      index: 1,
      question: "What happens when the cache fails?",
      answer: "Serve stale entries and fall back to the database.",
      grade: { score: 3, idealAnswer: "Shard the hot key and cache it." },
    });
    expect(graded.answeredAt).toBeDefined();

    const call = (await calls())[1];
    expect(call.args[call.args.indexOf("--resume") + 1]).toBe("fake-session-1");
    expect(call.args).toContain("--system-prompt");
    expect(call.prompt).toContain("What happens when the cache fails?");
    expect(call.prompt).toContain("Serve stale entries");

    await answerFollowUp(SLUG, a.id, 1, "Second try.");
    const followUps = await getFollowUps(SLUG, a.id);
    expect(followUps).toHaveLength(3);
    expect(followUps[1].answer).toBe("Second try.");
    expect(followUps[0].answer).toBeUndefined();
  });

  it("rejects an unknown index and an attempt without an evaluation", async () => {
    const a = await finishedAttempt();
    await expect(answerFollowUp(SLUG, a.id, 0, "x")).rejects.toBeInstanceOf(NoEvaluationError);
    expect(await getFollowUps(SLUG, a.id)).toEqual([]);
    await startEvaluation(SLUG, a.id);
    await settled(a.id);
    await expect(answerFollowUp(SLUG, a.id, 7, "x")).rejects.toBeInstanceOf(FollowUpNotFoundError);
  });

  it("leaves the follow-up unanswered when grading fails", async () => {
    const a = await finishedAttempt();
    await startEvaluation(SLUG, a.id);
    await settled(a.id);
    process.env.FAKE_CLAUDE_MODE = "error";
    await expect(answerFollowUp(SLUG, a.id, 0, "x")).rejects.toThrow(/login/);
    expect((await getFollowUps(SLUG, a.id))[0].answer).toBeUndefined();
  });
});
