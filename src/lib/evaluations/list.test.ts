import { describe, expect, it } from "vitest";
import type { Attempt, EvaluationSummary } from "@/lib/attempts/types";
import { DEAD_RUN_ERROR, STALE_RUN_ERROR, type RunContext } from "@/lib/evaluation/stale";
import { listEvaluations } from "./list";

function attempt(slug: string, id: string, createdAt: string, evaluation?: EvaluationSummary): Attempt {
  return {
    id,
    slug,
    status: "finished",
    createdAt,
    updatedAt: createdAt,
    elapsedSeconds: 600,
    notes: { requirements: "", estimation: "", api: "", dataModel: "", deepDives: "" },
    revealedClarifications: [],
    selfCheck: {},
    ...(evaluation && { evaluation }),
  };
}

const questions = [
  { slug: "url-shortener", title: "Design a URL Shortener" },
  { slug: "pastebin", title: "Design Pastebin" },
];

const BOOT = "this-server";
const ctx: RunContext = { bootId: BOOT, now: Date.parse("2026-12-18T14:05:00.000Z"), timeoutMs: 300_000 };

const done = (finishedAt: string, score: number): EvaluationSummary => ({
  status: "done",
  startedAt: finishedAt,
  finishedAt,
  score,
  verdict: "hire",
  model: "opus",
});

describe("listEvaluations", () => {
  it("lists every evaluated attempt, newest evaluation first, with its question and attempt number", () => {
    const rows = listEvaluations(
      questions,
      [
        attempt("url-shortener", "20261218-120000-cccc", "2026-12-18T12:00:00.000Z", done("2026-12-18T12:40:00.000Z", 80)),
        attempt("pastebin", "20261218-110000-bbbb", "2026-12-18T11:00:00.000Z", done("2026-12-18T13:00:00.000Z", 55)),
        attempt("url-shortener", "20261218-100000-aaaa", "2026-12-18T10:00:00.000Z", done("2026-12-18T10:40:00.000Z", 60)),
      ],
      ctx,
    );
    expect(rows.map((r) => [r.questionTitle, r.attemptNumber, r.evaluation.score])).toEqual([
      ["Design Pastebin", 1, 55],
      ["Design a URL Shortener", 2, 80],
      ["Design a URL Shortener", 1, 60],
    ]);
    expect(rows[0]).toMatchObject({ slug: "pastebin", attemptId: "20261218-110000-bbbb", date: "2026-12-18T13:00:00.000Z" });
  });

  it("numbers attempts among all of the question's attempts, evaluated or not", () => {
    const rows = listEvaluations(
      questions,
      [
        attempt("url-shortener", "20261218-120000-cccc", "2026-12-18T12:00:00.000Z", done("2026-12-18T12:40:00.000Z", 80)),
        attempt("url-shortener", "20261218-100000-aaaa", "2026-12-18T10:00:00.000Z"),
      ],
      ctx,
    );
    expect(rows.map((r) => r.attemptNumber)).toEqual([2]);
  });

  it("includes running and failed evaluations, dated by when they started or ended", () => {
    const running: EvaluationSummary = { status: "running", startedAt: "2026-12-18T14:00:00.000Z", bootId: BOOT };
    const failed: EvaluationSummary = {
      status: "error",
      startedAt: "2026-12-18T09:00:00.000Z",
      finishedAt: "2026-12-18T09:05:00.000Z",
      error: "timed out",
    };
    const rows = listEvaluations(
      questions,
      [
        attempt("url-shortener", "20261218-120000-cccc", "2026-12-18T12:00:00.000Z", running),
        attempt("pastebin", "20261218-080000-bbbb", "2026-12-18T08:00:00.000Z", failed),
      ],
      ctx,
    );
    expect(rows.map((r) => [r.evaluation.status, r.date])).toEqual([
      ["running", "2026-12-18T14:00:00.000Z"],
      ["error", "2026-12-18T09:05:00.000Z"],
    ]);
  });

  it("lists a run started by an earlier server as failed at once", () => {
    const dead: EvaluationSummary = { status: "running", startedAt: "2026-12-18T14:04:00.000Z", bootId: "earlier" };
    const [row] = listEvaluations(
      questions,
      [attempt("url-shortener", "20261218-120000-cccc", "2026-12-18T12:00:00.000Z", dead)],
      ctx,
    );
    expect(row.evaluation).toEqual({ ...dead, status: "error", error: DEAD_RUN_ERROR });
    expect(row.date).toBe(dead.startedAt);
  });

  it("lists a run of this server as failed only past the CLI's timeout", () => {
    const run: EvaluationSummary = { status: "running", startedAt: "2026-12-18T13:50:00.000Z", bootId: BOOT };
    const list = (timeoutMs: number) =>
      listEvaluations(questions, [attempt("url-shortener", "20261218-120000-cccc", "2026-12-18T12:00:00.000Z", run)], {
        ...ctx,
        timeoutMs,
      });
    expect(list(300_000)[0].evaluation).toMatchObject({ status: "error", error: STALE_RUN_ERROR });
    // A 30-minute CLAUDE_TIMEOUT_MS: a run going for 15 minutes is still live.
    expect(list(30 * 60_000)[0].evaluation.status).toBe("running");
  });

  it("keeps the previous score of a failed re-run", () => {
    const last = { score: 72, verdict: "hire" as const, model: "opus", finishedAt: "2026-12-18T09:00:00.000Z" };
    const failed: EvaluationSummary = { status: "error", startedAt: "2026-12-18T13:00:00.000Z", error: "timed out", last };
    const [row] = listEvaluations(
      questions,
      [attempt("url-shortener", "20261218-120000-cccc", "2026-12-18T12:00:00.000Z", failed)],
      ctx,
    );
    expect(row.evaluation.last).toEqual(last);
  });

  it("skips attempts of questions no longer in the catalog", () => {
    const rows = listEvaluations(
      questions,
      [attempt("gone", "20261218-120000-cccc", "2026-12-18T12:00:00.000Z", done("2026-12-18T12:40:00.000Z", 80))],
      ctx,
    );
    expect(rows).toEqual([]);
  });
});
