import { describe, expect, it } from "vitest";
import { evaluationJsonSchema, followUpGradeSchema, parseEvaluationOutput } from "./schema";
import { DIMENSIONS } from "./types";

const valid = () => ({
  summary: "Solid.",
  verdict: "hire",
  dimensions: [...DIMENSIONS].reverse().map((d) => ({ id: d.id, score: 3, justification: "Because." })),
  keyPoints: [
    { id: "b", status: "partial", reason: "Half." },
    { id: "unknown", status: "covered", reason: "Not a key point." },
    { id: "a", status: "covered", reason: "Yes." },
    { id: "a", status: "missing", reason: "Duplicate." },
  ],
  strengths: ["Clear."],
  gaps: [],
  validAlternatives: [],
  followUpQuestions: ["Q1?", "Q2?", "Q3?"],
});

describe("evaluationJsonSchema", () => {
  it("requires exactly 7 dimensions, 3-5 follow-ups and 1-5 strengths, and leaves computed fields out", () => {
    const p = evaluationJsonSchema.properties;
    expect([p.dimensions.minItems, p.dimensions.maxItems]).toEqual([7, 7]);
    expect([p.followUpQuestions.minItems, p.followUpQuestions.maxItems]).toEqual([3, 5]);
    expect([p.strengths.minItems, p.strengths.maxItems]).toEqual([1, 5]);
    for (const computed of ["score", "model", "sessionId", "createdAt", "durationMs"]) {
      expect(Object.keys(p)).not.toContain(computed);
    }
  });
});

describe("parseEvaluationOutput", () => {
  it("orders dimensions as the rubric and keeps one entry per known key point, in question order", () => {
    const out = parseEvaluationOutput(valid(), ["a", "b", "c"]);
    expect(out.dimensions.map((d) => d.id)).toEqual(DIMENSIONS.map((d) => d.id));
    expect(out.keyPoints).toEqual([
      { id: "a", status: "covered", reason: "Yes." },
      { id: "b", status: "partial", reason: "Half." },
    ]);
  });

  it("rejects a repeated dimension, a score outside 1-4 and a missing field", () => {
    const repeated = valid();
    repeated.dimensions[0] = { ...repeated.dimensions[1] };
    expect(() => parseEvaluationOutput(repeated, ["a"])).toThrow(/dimension/i);

    const outOfRange = valid();
    outOfRange.dimensions[0].score = 5;
    expect(() => parseEvaluationOutput(outOfRange, ["a"])).toThrow();

    const noVerdict: Partial<ReturnType<typeof valid>> = valid();
    delete noVerdict.verdict;
    expect(() => parseEvaluationOutput(noVerdict, ["a"])).toThrow(/verdict/);
  });
});

describe("followUpGradeSchema", () => {
  it("accepts a 1-4 score with feedback and an ideal answer", () => {
    expect(followUpGradeSchema.parse({ score: 2, feedback: "f", idealAnswer: "i" }).score).toBe(2);
    expect(followUpGradeSchema.safeParse({ score: 0, feedback: "f", idealAnswer: "i" }).success).toBe(false);
  });
});
