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
        evaluation: { status: "done", startedAt: "t", score: 74 },
      }),
      attempt("one", { updatedAt: "2026-12-18T12:00:00.000Z" }),
      attempt("one", { status: "finished", evaluation: { status: "done", startedAt: "t", score: 61 } }),
      attempt("two", { updatedAt: "2026-12-18T08:00:00.000Z" }),
      attempt("two", { updatedAt: "2026-12-18T07:00:00.000Z" }),
    ]);
    expect(p.one).toEqual({
      slug: "one",
      status: "solved",
      attempts: 3,
      openAttempts: 1,
      bestScore: 74,
      lastActivity: "2026-12-18T12:00:00.000Z",
    });
    expect(p.two).toEqual({
      slug: "two",
      status: "in-progress",
      attempts: 2,
      openAttempts: 2,
      lastActivity: "2026-12-18T08:00:00.000Z",
    });
  });

  it("counts no open attempts once every attempt is finished", () => {
    const p = computeProgress([attempt("one", { status: "finished" })]);
    expect(p.one).toMatchObject({ status: "solved", attempts: 1, openAttempts: 0 });
    expect(p.one.bestScore).toBeUndefined();
  });
});
