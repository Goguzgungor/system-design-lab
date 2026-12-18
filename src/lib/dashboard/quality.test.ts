import { describe, expect, it } from "vitest";
import type { Attempt, EvaluationSummary, Verdict } from "@/lib/attempts/types";
import type { QuestionSummary } from "@/lib/content/load";
import { computeQuality, needsRevisit, revisitList } from "./quality";

let seq = 0;
function attempt(slug: string, over: Partial<Attempt> = {}): Attempt {
  seq += 1;
  const created = `2026-12-10T10:00:${String(seq).padStart(2, "0")}.000Z`;
  return {
    id: `20261210-1000${String(seq).padStart(2, "0")}-abcd`,
    slug,
    status: "finished",
    createdAt: created,
    updatedAt: created,
    elapsedSeconds: 600,
    notes: { requirements: "x", estimation: "", api: "", dataModel: "", deepDives: "" },
    revealedClarifications: [],
    selfCheck: {},
    ...over,
  };
}

const done = (score: number, verdict?: Verdict): EvaluationSummary => ({
  status: "done",
  startedAt: "2026-12-11T10:00:00.000Z",
  finishedAt: "2026-12-11T10:02:00.000Z",
  score,
  ...(verdict && { verdict }),
});

const question = (slug: string): QuestionSummary => ({
  slug,
  title: `Design ${slug}`,
  difficulty: "easy",
  category: "infrastructure",
  tags: [],
  summary: "s",
  timeLimitMinutes: 45,
});

describe("needsRevisit", () => {
  it("is true for a verdict below hire or a score under 60", () => {
    expect(needsRevisit({ bestScore: 80, bestVerdict: "no-hire" })).toBe(true);
    expect(needsRevisit({ bestScore: 52, bestVerdict: "strong-no-hire" })).toBe(true);
    expect(needsRevisit({ bestScore: 59 })).toBe(true);
    expect(needsRevisit({ bestScore: 59, bestVerdict: "hire" })).toBe(true);
  });
  it("is false for hire or better with a score of 60 or more, or without an evaluation", () => {
    expect(needsRevisit({ bestScore: 60, bestVerdict: "hire" })).toBe(false);
    expect(needsRevisit({ bestScore: 90, bestVerdict: "strong-hire" })).toBe(false);
    expect(needsRevisit({ bestScore: 75 })).toBe(false);
    expect(needsRevisit(undefined)).toBe(false);
  });
});

describe("computeQuality", () => {
  it("has no entry for questions without an evaluation", () => {
    expect(computeQuality([attempt("a"), attempt("b", { status: "in-progress" })])).toEqual({});
  });

  it("takes the best score and the best verdict over the attempts", () => {
    const q = computeQuality([
      attempt("a", { evaluation: done(52, "no-hire") }),
      attempt("a", { evaluation: done(78, "hire") }),
      attempt("a", { evaluation: done(40, "strong-no-hire") }),
    ]);
    expect(q.a).toEqual({ bestScore: 78, bestVerdict: "hire" });
  });

  it("keeps the previous result while a re-run runs or after it failed", () => {
    const last = { score: 52, verdict: "no-hire" as const, finishedAt: "2026-12-11T10:02:00.000Z" };
    const q = computeQuality([
      attempt("a", { evaluation: { status: "running", startedAt: "2026-12-12T10:00:00.000Z", last } }),
      attempt("b", { evaluation: { status: "error", startedAt: "2026-12-12T10:00:00.000Z", error: "x", last } }),
      attempt("c", { evaluation: { status: "running", startedAt: "2026-12-12T10:00:00.000Z" } }),
    ]);
    expect(q.a).toEqual({ bestScore: 52, bestVerdict: "no-hire" });
    expect(q.b).toEqual({ bestScore: 52, bestVerdict: "no-hire" });
    expect(q.c).toBeUndefined();
  });

  it("omits the verdict when no evaluation carries one", () => {
    expect(computeQuality([attempt("a", { evaluation: done(70) })]).a).toEqual({ bestScore: 70 });
  });
});

describe("revisitList", () => {
  it("lists questions below the bar, lowest score first, and skips the rest and unknown slugs", () => {
    const quality = computeQuality([
      attempt("a", { evaluation: done(58, "no-hire") }),
      attempt("b", { evaluation: done(30, "strong-no-hire") }),
      attempt("c", { evaluation: done(85, "hire") }),
      attempt("gone", { evaluation: done(10, "strong-no-hire") }),
    ]);
    const list = revisitList([question("a"), question("b"), question("c")], quality);
    expect(list.map((i) => i.question.slug)).toEqual(["b", "a"]);
    expect(list[0]).toMatchObject({ bestScore: 30, bestVerdict: "strong-no-hire" });
  });

  it("is empty when nothing needs another go", () => {
    expect(revisitList([question("c")], { c: { bestScore: 85, bestVerdict: "hire" } })).toEqual([]);
  });
});
