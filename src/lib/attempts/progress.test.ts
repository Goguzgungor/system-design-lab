import { describe, expect, it } from "vitest";
import { computeProgress } from "./progress";
import type { Attempt } from "./types";

let seq = 0;
function attempt(slug: string, over: Partial<Attempt> = {}): Attempt {
  seq += 1;
  return {
    id: `20261218-1000${String(seq).padStart(2, "0")}-abcd`,
    slug,
    status: "in-progress",
    createdAt: "2026-12-18T10:00:00.000Z",
    updatedAt: "2026-12-18T10:00:00.000Z",
    elapsedSeconds: 0,
    notes: { requirements: "", estimation: "", api: "", dataModel: "", deepDives: "" },
    revealedClarifications: [],
    selfCheck: {},
    ...over,
  };
}

describe("computeProgress", () => {
  it("lists only questions with attempts", () => {
    expect(computeProgress([])).toEqual({});
  });

  it("marks a question solved once any attempt is finished, and still counts its open attempts", () => {
    const p = computeProgress([
      attempt("one", {
        status: "finished",
        updatedAt: "2026-12-18T09:00:00.000Z",
        evaluation: { status: "done", startedAt: "t", score: 74, verdict: "hire" },
      }),
      attempt("one", { updatedAt: "2026-12-18T12:00:00.000Z" }),
      attempt("one", { status: "finished", evaluation: { status: "done", startedAt: "t", score: 61, verdict: "no-hire" } }),
      attempt("two", { updatedAt: "2026-12-18T08:00:00.000Z" }),
      attempt("two", { updatedAt: "2026-12-18T07:00:00.000Z" }),
    ]);
    expect(p.one).toEqual({
      slug: "one",
      status: "solved",
      attempts: 3,
      finished: 2,
      openAttempts: 1,
      bestScore: 74,
      lastActivity: "2026-12-18T12:00:00.000Z",
    });
    expect(p.two).toEqual({
      slug: "two",
      status: "in-progress",
      attempts: 2,
      finished: 0,
      openAttempts: 2,
      lastActivity: "2026-12-18T08:00:00.000Z",
    });
  });

  it("keeps the best score of a re-run that is running or failed (its last successful outcome)", () => {
    const last = { score: 72, verdict: "hire" as const, model: "opus", finishedAt: "2026-12-18T09:00:00.000Z" };
    const p = computeProgress([
      attempt("one", { status: "finished", evaluation: { status: "error", startedAt: "t", error: "timed out", last } }),
      attempt("one", { status: "finished", evaluation: { status: "done", startedAt: "t", score: 61, verdict: "no-hire" } }),
      attempt("two", { status: "finished", evaluation: { status: "running", startedAt: "t", last } }),
      attempt("three", { status: "finished", evaluation: { status: "error", startedAt: "t", error: "timed out" } }),
    ]);
    expect(p.one.bestScore).toBe(72);
    expect(p.two.bestScore).toBe(72);
    expect(p.three.bestScore).toBeUndefined();
  });

  it("counts a question solved only with a finished attempt that isn't empty; an empty one is attempted", () => {
    const p = computeProgress([
      attempt("empty", { status: "finished", finishedEmpty: true }),
      attempt("both", { status: "finished", finishedEmpty: true }),
      attempt("both", { status: "finished", finishedEmpty: false }),
    ]);
    expect(p.empty).toMatchObject({ status: "in-progress", attempts: 1, openAttempts: 0 });
    expect(p.both.status).toBe("solved");
  });

  it("counts no open attempts once every attempt is finished", () => {
    const p = computeProgress([attempt("one", { status: "finished" })]);
    expect(p.one).toMatchObject({ status: "solved", attempts: 1, openAttempts: 0 });
    expect(p.one.bestScore).toBeUndefined();
  });

  it("counts finished attempts, empty ones too, apart from open ones", () => {
    const p = computeProgress([
      attempt("one", { status: "finished", finishedEmpty: true }),
      attempt("one", { status: "in-progress" }),
      attempt("two", { status: "in-progress" }),
    ]);
    expect(p.one.finished).toBe(1);
    expect(p.two.finished).toBe(0);
  });
});
