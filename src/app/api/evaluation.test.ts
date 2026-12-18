import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { attemptDir, createAttempt, finishAttempt } from "@/lib/attempts/store";
import type { EvaluationSummary } from "@/lib/attempts/types";
import type { EvaluationResult, FollowUp } from "@/lib/evaluation/types";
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
  for (const k of ["DATA_DIR", "CONTENT_DIR", "CLAUDE_BIN", "FAKE_CLAUDE_MODE"]) delete process.env[k];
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

describe("follow-ups API", () => {
  it("lists the follow-ups and grades an answer", async () => {
    const id = await evaluated();
    const list: FollowUp[] = await (await followups.GET(req("GET"), ctx(SLUG, id))).json();
    expect(list.map((f) => f.index)).toEqual([0, 1, 2]);

    const res = await followups.POST(req("POST", { index: 2, answer: "A TTL per link." }), ctx(SLUG, id));
    expect(res.status).toBe(200);
    const graded: FollowUp = await res.json();
    expect(graded).toMatchObject({ index: 2, answer: "A TTL per link.", grade: { score: 3 } });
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

  it("returns 502 with the CLI's message when grading fails", async () => {
    const id = await evaluated();
    process.env.FAKE_CLAUDE_MODE = "error";
    const res = await followups.POST(req("POST", { index: 0, answer: "x" }), ctx(SLUG, id));
    expect(res.status).toBe(502);
    expect((await res.json()).error).toMatch(/login/);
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
    expect(await (await settings.GET()).json()).toEqual({ evaluatorModel: "opus", feedbackLanguage: "en" });
    const res = await settings.PUT(req("PUT", { feedbackLanguage: "tr" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ evaluatorModel: "opus", feedbackLanguage: "tr" });
    expect(await (await settings.GET()).json()).toEqual({ evaluatorModel: "opus", feedbackLanguage: "tr" });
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
