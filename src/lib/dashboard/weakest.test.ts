import { describe, expect, it } from "vitest";
import type { Attempt, EvaluationSummary } from "@/lib/attempts/types";
import { DIMENSIONS, type DimensionId, type RubricScore } from "@/lib/evaluation/types";
import { latestEvaluatedAttempts, weakestAreas } from "./weakest";

const scores = (over: Partial<Record<DimensionId, RubricScore>> = {}) => ({
  dimensions: DIMENSIONS.map((d) => ({ id: d.id, score: (over[d.id] ?? 3) as RubricScore, justification: "j" })),
});

describe("weakestAreas", () => {
  it("is empty without evaluations", () => {
    expect(weakestAreas([])).toEqual([]);
  });

  it("averages each dimension and returns the weakest three, lowest first", () => {
    const areas = weakestAreas([
      scores({ estimation: 1, reliability: 2, tradeoffs: 2, scalability: 3 }),
      scores({ estimation: 2, reliability: 2, tradeoffs: 3, scalability: 4 }),
    ]);
    expect(areas.map((a) => a.id)).toEqual(["estimation", "reliability", "tradeoffs"]);
    expect(areas[0]).toEqual({ id: "estimation", label: "Capacity estimation", average: 1.5, count: 2 });
    expect(areas[1].average).toBe(2);
    expect(areas[2].average).toBe(2.5);
  });

  it("breaks ties in rubric order and respects the limit", () => {
    const areas = weakestAreas([scores()], 2);
    expect(areas.map((a) => a.id)).toEqual(["requirements", "estimation"]);
  });

  it("counts only the evaluations that scored a dimension", () => {
    const partial = { dimensions: [{ id: "estimation" as const, score: 1 as RubricScore, justification: "j" }] };
    const areas = weakestAreas([partial, scores()]);
    expect(areas[0]).toMatchObject({ id: "estimation", count: 2, average: 2 });
    expect(areas.find((a) => a.id === "requirements")?.count).toBe(1);
  });
});

let seq = 0;
function attempt(slug: string, evaluation?: EvaluationSummary): Attempt {
  seq += 1;
  const created = `2026-12-10T10:00:${String(seq).padStart(2, "0")}.000Z`;
  return {
    id: `20261210-1000${String(seq).padStart(2, "0")}-abcd`,
    slug,
    status: "finished",
    createdAt: created,
    updatedAt: created,
    elapsedSeconds: 1,
    notes: { requirements: "", estimation: "", api: "", dataModel: "", deepDives: "" },
    revealedClarifications: [],
    selfCheck: {},
    ...(evaluation && { evaluation }),
  };
}
const done = (finishedAt: string): EvaluationSummary => ({ status: "done", startedAt: finishedAt, finishedAt, score: 50 });

describe("latestEvaluatedAttempts", () => {
  it("picks, per question, the attempt whose settled evaluation finished last", () => {
    const old = attempt("a", done("2026-12-11T10:00:00.000Z"));
    const recent = attempt("a", done("2026-12-12T10:00:00.000Z"));
    const other = attempt("b", done("2026-12-09T10:00:00.000Z"));
    const picked = latestEvaluatedAttempts([old, recent, other, attempt("c")]);
    expect(picked.map((p) => p.id).sort()).toEqual([recent.id, other.id].sort());
  });

  it("counts a re-run in flight or failed by its previous outcome", () => {
    const last = { score: 40, finishedAt: "2026-12-13T10:00:00.000Z" };
    const rerun = attempt("a", { status: "error", startedAt: "2026-12-14T10:00:00.000Z", error: "x", last });
    const older = attempt("a", done("2026-12-11T10:00:00.000Z"));
    expect(latestEvaluatedAttempts([older, rerun])).toEqual([{ slug: "a", id: rerun.id }]);
  });
});
