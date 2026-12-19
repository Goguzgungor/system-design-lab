import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { attemptDir, createAttempt, finishAttempt } from "@/lib/attempts/store";
import type { EvaluationSummary } from "@/lib/attempts/types";
import type { EvaluationResult, FollowUp } from "@/lib/evaluation/types";
import { DEFAULT_SETTINGS } from "@/lib/settings";
import { restoreSafeEnv } from "@/test/safe-env";
import * as evaluation from "./questions/[slug]/attempts/[attemptId]/evaluation/route";
import * as followups from "./questions/[slug]/attempts/[attemptId]/followups/route";
import * as status from "./evaluator/status/route";
import * as settings from "./settings/route";

vi.mock("next/server", () => ({ connection: async () => {} }));

const SLUG = "url-shortener";
const fixtures = path.resolve(import.meta.dirname, "../../lib/evaluation/__fixtures__");
let dir: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "sdl-eval-api-"));
  process.env.DATA_DIR = dir;
  process.env.CONTENT_DIR = path.resolve(import.meta.dirname, "../../lib/content/__fixtures__/content");
  process.env.CLAUDE_BIN = path.join(fixtures, "fake-claude-ok.mjs");
});

afterEach(async () => {
  restoreSafeEnv();
  for (const k of ["CONTENT_DIR", "FAKE_CLAUDE_MODE", "FAKE_CLAUDE_DELAY_MS", "FAKE_CLAUDE_LOG"]) {
    delete process.env[k];
  }
  await fs.rm(dir, { recursive: true, force: true });
});

const ctx = (slug: string, attemptId: string) => ({ params: Promise.resolve({ slug, attemptId }) });
const req = (method: string, body?: unknown) =>
  new Request("http://localhost/api", { method, body: body === undefined ? undefined : JSON.stringify(body) });

type EvaluationState = { summary: EvaluationSummary | null; result?: EvaluationResult };

async function evaluated(): Promise<string> {
  const a = await createAttempt(SLUG);
  await finishAttempt(SLUG, a.id, 600);
  expect((await evaluation.POST(req("POST"), ctx(SLUG, a.id))).status).toBe(202);
  await vi.waitFor(
    async () => {
      const state: EvaluationState = await (await evaluation.GET(req("GET"), ctx(SLUG, a.id))).json();
      expect(state.summary?.status).toBe("done");
    },
    { timeout: 10_000, interval: 25 },
  );
  return a.id;
}

describe("evaluation API", () => {
  it("GET before any evaluation returns a null summary", async () => {
    const a = await createAttempt(SLUG);
    expect(await (await evaluation.GET(req("GET"), ctx(SLUG, a.id))).json()).toEqual({ summary: null });
  });

  it("POST on an unfinished attempt is 409; unknown attempts are 404", async () => {
    const a = await createAttempt(SLUG);
    expect((await evaluation.POST(req("POST"), ctx(SLUG, a.id))).status).toBe(409);
    expect((await evaluation.POST(req("POST"), ctx(SLUG, "20260101-000000-abcd"))).status).toBe(404);
    expect((await evaluation.GET(req("GET"), ctx("nope", a.id))).status).toBe(404);
  });

  it("POST starts an evaluation (202); GET returns the summary and the result; a second POST while running is 409", async () => {
    const a = await createAttempt(SLUG);
    await finishAttempt(SLUG, a.id, 600);
    const res = await evaluation.POST(req("POST"), ctx(SLUG, a.id));
    expect(res.status).toBe(202);
    expect((await res.json()).status).toBe("running");
    expect((await evaluation.POST(req("POST"), ctx(SLUG, a.id))).status).toBe(409);

    await vi.waitFor(
      async () => {
        const state: EvaluationState = await (await evaluation.GET(req("GET"), ctx(SLUG, a.id))).json();
        expect(state.summary?.status).toBe("done");
        expect(state.result?.score).toBe(state.summary?.score);
      },
      { timeout: 10_000, interval: 25 },
    );
  });
});

describe("evaluation API with hand-edited files", () => {
  it("GET answers 200 without a result when evaluation.json is invalid", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const id = await evaluated();
    await fs.writeFile(path.join(attemptDir(SLUG, id), "evaluation.json"), JSON.stringify({ score: "high" }));
    const res = await evaluation.GET(req("GET"), ctx(SLUG, id));
    expect(res.status).toBe(200);
    const state: EvaluationState = await res.json();
    expect(state.summary?.status).toBe("done");
    expect(state.result).toBeUndefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

/** Follow-up `index` once GET no longer shows it being graded. */
async function gradingEnded(id: string, index: number): Promise<FollowUp> {
  return vi.waitFor(
    async () => {
      const list: FollowUp[] = await (await followups.GET(req("GET"), ctx(SLUG, id))).json();
      const followUp = list.find((f) => f.index === index)!;
      expect(followUp.grading?.status).not.toBe("running");
      return followUp;
    },
    { timeout: 10_000, interval: 25 },
  );
}

describe("follow-ups API", () => {
  it("lists the follow-ups; POST starts grading an answer (202) and GET shows it graded", async () => {
    const id = await evaluated();
    const list: FollowUp[] = await (await followups.GET(req("GET"), ctx(SLUG, id))).json();
    expect(list.map((f) => f.index)).toEqual([0, 1, 2]);

    const res = await followups.POST(req("POST", { index: 2, answer: "A TTL per link." }), ctx(SLUG, id));
    expect(res.status).toBe(202);
    const started: FollowUp = await res.json();
    expect(started).toMatchObject({ index: 2, grading: { status: "running", answer: "A TTL per link." } });

    expect(await gradingEnded(id, 2)).toMatchObject({ index: 2, answer: "A TTL per link.", grade: { score: 3 } });
  });

  it("GET shows an answer being graded, and a second POST for it is 409 without another CLI call", async () => {
    const id = await evaluated();
    const log = path.join(dir, "calls.jsonl");
    process.env.FAKE_CLAUDE_LOG = log;
    process.env.FAKE_CLAUDE_DELAY_MS = "400";
    expect((await followups.POST(req("POST", { index: 0, answer: "Shard by user." }), ctx(SLUG, id))).status).toBe(202);

    const list: FollowUp[] = await (await followups.GET(req("GET"), ctx(SLUG, id))).json();
    expect(list[0].grading).toMatchObject({ status: "running", answer: "Shard by user." });
    const again = await followups.POST(req("POST", { index: 0, answer: "Shard by user." }), ctx(SLUG, id));
    expect(again.status).toBe(409);
    expect((await again.json()).error).toMatch(/already being graded/);

    expect((await gradingEnded(id, 0)).grade).toBeDefined();
    expect((await fs.readFile(log, "utf8")).trim().split("\n")).toHaveLength(1);
  });

  it("validates the body, the index and that an evaluation exists", async () => {
    const a = await createAttempt(SLUG);
    await finishAttempt(SLUG, a.id, 600);
    expect((await followups.POST(req("POST", { index: 0, answer: "x" }), ctx(SLUG, a.id))).status).toBe(409);

    const id = await evaluated();
    for (const body of [{ index: 0, answer: "" }, { index: -1, answer: "x" }, { index: 0 }, { index: 0, answer: "x", extra: 1 }]) {
      expect((await followups.POST(req("POST", body), ctx(SLUG, id))).status).toBe(400);
    }
    expect((await followups.POST(req("POST", { index: 9, answer: "x" }), ctx(SLUG, id))).status).toBe(400);
  });

  it("GET shows a failed grading with the CLI's message and the answer, to try again", async () => {
    const id = await evaluated();
    process.env.FAKE_CLAUDE_MODE = "error";
    expect((await followups.POST(req("POST", { index: 0, answer: "x" }), ctx(SLUG, id))).status).toBe(202);
    const failed = await gradingEnded(id, 0);
    expect(failed.grade).toBeUndefined();
    expect(failed.grading).toMatchObject({ status: "error", answer: "x", error: expect.stringMatching(/login/) });

    delete process.env.FAKE_CLAUDE_MODE;
    expect((await followups.POST(req("POST", { index: 0, answer: "x" }), ctx(SLUG, id))).status).toBe(202);
    expect((await gradingEnded(id, 0)).grade).toBeDefined();
  });
});

describe("evaluator status API", () => {
  it("reports the CLI version, or that it is unavailable", async () => {
    expect(await (await status.GET()).json()).toEqual({ available: true, version: "9.9.9 (Fake Claude)" });
    process.env.CLAUDE_BIN = path.join(fixtures, "no-such-claude");
    const res = await (await status.GET()).json();
    expect(res.available).toBe(false);
    expect(res.error).toMatch(/not found/);
  });
});

describe("settings API", () => {
  it("GET returns defaults; PUT merges a valid patch", async () => {
    expect(await (await settings.GET()).json()).toEqual(DEFAULT_SETTINGS);
    const res = await settings.PUT(req("PUT", { feedbackLanguage: "tr", checkIns: "off" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ...DEFAULT_SETTINGS, feedbackLanguage: "tr", checkIns: "off" });
    expect(await (await settings.GET()).json()).toEqual({ ...DEFAULT_SETTINGS, feedbackLanguage: "tr", checkIns: "off" });
  });

  it("PUT rejects invalid values with 400", async () => {
    const bad = [
      { evaluatorModel: "" },
      { evaluatorModel: "x".repeat(65) },
      { evaluatorModel: "-x" },
      { evaluatorModel: "--resume" },
      { evaluatorModel: "sonnet --tools Bash" },
      { evaluatorModel: "opus;rm" },
      { feedbackLanguage: "de" },
      { interviewerModel: "--resume" },
      { checkIns: "sometimes" },
      { other: 1 },
    ];
    for (const body of bad) {
      expect((await settings.PUT(req("PUT", body))).status).toBe(400);
    }
  });

  it("PUT accepts aliases and full model names", async () => {
    for (const evaluatorModel of ["fable", "claude-sonnet-4-5", "claude-opus-4-1[1m]", "us.anthropic.claude-x:0"]) {
      const res = await settings.PUT(req("PUT", { evaluatorModel }));
      expect(res.status).toBe(200);
      expect((await res.json()).evaluatorModel).toBe(evaluatorModel);
    }
  });
});
