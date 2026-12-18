import { describe, expect, it } from "vitest";
import type { Attempt, EvaluationSummary } from "@/lib/attempts/types";
import { STALE_RUN_ERROR } from "@/lib/evaluation/stale";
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

const NOW = Date.parse("2026-12-18T14:05:00.000Z");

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
      NOW,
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
      NOW,
    );
    expect(rows.map((r) => r.attemptNumber)).toEqual([2]);
  });

  it("includes running and failed evaluations, dated by when they started or ended", () => {
    const running: EvaluationSummary = { status: "running", startedAt: "2026-12-18T14:00:00.000Z" };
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
      NOW,
    );
    expect(rows.map((r) => [r.evaluation.status, r.date])).toEqual([
      ["running", "2026-12-18T14:00:00.000Z"],
      ["error", "2026-12-18T09:05:00.000Z"],
    ]);
  });

  it("lists a run that has been running for over 10 minutes (it died with the server) as failed", () => {
    const dead: EvaluationSummary = { status: "running", startedAt: "2026-12-18T13:50:00.000Z" };
    const [row] = listEvaluations(
      questions,
      [attempt("url-shortener", "20261218-120000-cccc", "2026-12-18T12:00:00.000Z", dead)],
      NOW,
    );
    expect(row.evaluation).toEqual({ status: "error", startedAt: dead.startedAt, error: STALE_RUN_ERROR });
    expect(row.date).toBe(dead.startedAt);
  });

  it("skips attempts of questions no longer in the catalog", () => {
    const rows = listEvaluations(
      questions,
      [attempt("gone", "20261218-120000-cccc", "2026-12-18T12:00:00.000Z", done("2026-12-18T12:40:00.000Z", 80))],
      NOW,
    );
    expect(rows).toEqual([]);
  });
});
