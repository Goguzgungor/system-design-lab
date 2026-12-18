import { describe, expect, it } from "vitest";
import type { KeyPoint } from "@/lib/content/schema";
import { computeScore } from "./score";
import { DIMENSIONS, type RubricScore } from "./types";

const kp = (id: string, weight: 1 | 2 | 3): KeyPoint => ({
  id,
  title: `Title ${id}`,
  description: `Description of ${id}.`,
  weight,
  signals: [],
});

const keyPoints = [kp("a", 3), kp("b", 3), kp("c", 3), kp("d", 2), kp("e", 2), kp("f", 2)];
const dims = (scores: RubricScore[]) =>
  DIMENSIONS.map((d, i) => ({ id: d.id, score: scores[i], justification: "j" }));

describe("computeScore", () => {
  it("is 100 for all 4s and every key point covered", () => {
    const coverage = keyPoints.map((k) => ({ id: k.id, status: "covered" as const }));
    expect(computeScore(dims([4, 4, 4, 4, 4, 4, 4]), keyPoints, coverage)).toBe(100);
  });

  it("is 0 for all 1s and every key point missing", () => {
    const coverage = keyPoints.map((k) => ({ id: k.id, status: "missing" as const }));
    expect(computeScore(dims([1, 1, 1, 1, 1, 1, 1]), keyPoints, coverage)).toBe(0);
  });

  it("weights partial coverage by half and counts unassessed key points as missing", () => {
    // dims mean 18/7 -> dimPct (18/7 - 1) / 3 = 11/21 ≈ 0.5238
    // key points: 3 + 1.5 + 0 + 2 + 1 + (f absent -> 0) = 7.5 of 15 -> kpPct 0.5
    // round(100 * (0.5 * 0.5238 + 0.5 * 0.5)) = round(51.19) = 51
    const coverage = [
      { id: "a", status: "covered" as const },
      { id: "b", status: "partial" as const },
      { id: "c", status: "missing" as const },
      { id: "d", status: "covered" as const },
      { id: "e", status: "partial" as const },
      { id: "zzz", status: "covered" as const },
    ];
    expect(computeScore(dims([4, 3, 3, 2, 2, 1, 3]), keyPoints, coverage)).toBe(51);
  });
});
