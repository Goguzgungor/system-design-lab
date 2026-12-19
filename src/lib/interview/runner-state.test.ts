import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { attemptDir, createAttempt, finishAttempt, setEvaluationSummary } from "@/lib/attempts/store";
import { evaluationResult } from "@/lib/evaluation/__fixtures__/evaluation-result";
import { restoreSafeEnv } from "@/test/safe-env";
import { getConversationState, say, turnDone } from "./runner";

// A delay hook in what decides whether a thread is open: the debrief reads the evaluation's state there,
// which takes a moment, and a reply can end meanwhile.
const hook = vi.hoisted(() => ({ beforeEvaluationState: null as null | (() => Promise<void>) }));
vi.mock("@/lib/evaluation/runner", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/evaluation/runner")>();
  return {
    ...actual,
    getEvaluationState: async (...args: Parameters<typeof actual.getEvaluationState>) => {
      await hook.beforeEvaluationState?.();
      return actual.getEvaluationState(...args);
    },
  };
});

const SLUG = "url-shortener";
const FAKE = path.resolve(import.meta.dirname, "../evaluation/__fixtures__/fake-claude-interviewer.mjs");
let dir: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "sdl-interview-state-"));
  process.env.DATA_DIR = dir;
  process.env.CONTENT_DIR = path.resolve(import.meta.dirname, "../content/__fixtures__/content");
  process.env.CLAUDE_BIN = FAKE;
});

afterEach(async () => {
  hook.beforeEvaluationState = null;
  restoreSafeEnv();
  for (const k of ["CONTENT_DIR", "FAKE_SLOW_MS"]) delete process.env[k];
  await fs.rm(dir, { recursive: true, force: true });
});

async function evaluatedAttempt(): Promise<string> {
  const id = (await createAttempt(SLUG)).id;
  await finishAttempt(SLUG, id, 900);
  const result = evaluationResult({
    followUpQuestions: ["How do you handle a hot key?", "What if the cache fails?", "How do links expire?"],
  });
  await fs.writeFile(path.join(attemptDir(SLUG, id), "evaluation.json"), JSON.stringify(result));
  await setEvaluationSummary(SLUG, id, {
    status: "done",
    startedAt: "2026-12-18T10:00:00.000Z",
    finishedAt: result.createdAt,
    score: result.score,
    verdict: result.verdict,
    model: result.model,
  });
  return id;
}

describe("getConversationState while a reply ends", () => {
  it("never reports a reply that ends during the read as interrupted", async () => {
    process.env.FAKE_SLOW_MS = "200";
    const id = await evaluatedAttempt();
    expect((await say(SLUG, id, "debrief", "Why was replication a gap?")).pending?.kind).toBe("reply");

    // The reply ends while the poll is checking whether the debrief is open.
    hook.beforeEvaluationState = () => turnDone(SLUG, id, "debrief");
    const state = await getConversationState(SLUG, id, "debrief");
    hook.beforeEvaluationState = null;

    expect(state.error).toBeNull();
    expect(state.pending).toBeNull();
    expect(state.messages.map((m) => m.role)).toEqual(["candidate", "interviewer"]);
  });
});
