import { afterEach, describe, expect, it, vi } from "vitest";
import {
  evaluationJsonSchemaFor,
  followUpGradeSchema,
  parseEvaluationOutput,
  storedEvaluationSchema,
  storedFollowUpsSchema,
} from "./schema";
import { DIMENSIONS } from "./types";

const IDS = ["a", "b", "c"];

const valid = () => ({
  summary: "Solid.",
  verdict: "hire",
  dimensions: [...DIMENSIONS].reverse().map((d) => ({ id: d.id, score: 3, justification: "Because." })),
  keyPoints: [
    { id: "b", status: "partial", reason: "Half." },
    { id: "c", status: "missing", reason: "No." },
    { id: "a", status: "covered", reason: "Yes." },
  ],
  strengths: ["Clear."],
  gaps: [],
  validAlternatives: [],
  followUpQuestions: ["Q1?", "Q2?", "Q3?"],
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("evaluationJsonSchemaFor", () => {
  const p = evaluationJsonSchemaFor(IDS).properties;

  it("requires exactly 7 dimensions, 3-5 follow-ups and 1-5 strengths, and leaves computed fields out", () => {
    expect([p.dimensions.minItems, p.dimensions.maxItems]).toEqual([7, 7]);
    expect([p.followUpQuestions.minItems, p.followUpQuestions.maxItems]).toEqual([3, 5]);
    expect([p.strengths.minItems, p.strengths.maxItems]).toEqual([1, 5]);
    for (const computed of ["score", "model", "sessionId", "createdAt", "durationMs"]) {
      expect(Object.keys(p)).not.toContain(computed);
    }
  });

  it("limits key point ids to the question's and requires one entry per key point", () => {
    expect(p.keyPoints.items.properties.id.enum).toEqual(IDS);
    expect([p.keyPoints.minItems, p.keyPoints.maxItems]).toEqual([3, 3]);
  });
});

describe("parseEvaluationOutput", () => {
  it("orders dimensions as the rubric and key points as the question", () => {
    const out = parseEvaluationOutput(valid(), IDS);
    expect(out.dimensions.map((d) => d.id)).toEqual(DIMENSIONS.map((d) => d.id));
    expect(out.keyPoints.map((k) => k.id)).toEqual(IDS);
  });

  it("strips keys the model is not asked for, such as score and model", () => {
    const out = parseEvaluationOutput({ ...valid(), score: 999, model: "evil", sessionId: "forged" }, IDS);
    expect(out).not.toHaveProperty("score");
    expect(out).not.toHaveProperty("model");
    expect(out).not.toHaveProperty("sessionId");
  });

  it("rejects an unknown key point id and the wrong number of key points", () => {
    const unknown = valid();
    unknown.keyPoints[0].id = "zzz";
    expect(() => parseEvaluationOutput(unknown, IDS)).toThrow();

    const short = valid();
    short.keyPoints.pop();
    expect(() => parseEvaluationOutput(short, IDS)).toThrow();
  });

  it("keeps the first of a repeated key point and warns about the one left unassessed", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const repeated = valid();
    repeated.keyPoints[1] = { id: "b", status: "missing", reason: "Again." };
    const out = parseEvaluationOutput(repeated, IDS);
    expect(out.keyPoints).toEqual([
      { id: "a", status: "covered", reason: "Yes." },
      { id: "b", status: "partial", reason: "Half." },
    ]);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/did not assess key point\(s\) c/));
  });

  it("rejects a repeated dimension, a score outside 1-4 and a missing field", () => {
    const repeated = valid();
    repeated.dimensions[0] = { ...repeated.dimensions[1] };
    expect(() => parseEvaluationOutput(repeated, IDS)).toThrow(/dimension/i);

    const outOfRange = valid();
    outOfRange.dimensions[0].score = 5;
    expect(() => parseEvaluationOutput(outOfRange, IDS)).toThrow();

    const noVerdict: Partial<ReturnType<typeof valid>> = valid();
    delete noVerdict.verdict;
    expect(() => parseEvaluationOutput(noVerdict, IDS)).toThrow(/verdict/);
  });
});

describe("stored file schemas", () => {
  it("accept a saved result and follow-ups, and reject hand-edited shapes", () => {
    const saved = { ...valid(), score: 50, model: "opus", sessionId: "s", createdAt: "2026-12-18T00:00:00.000Z", durationMs: 1 };
    expect(storedEvaluationSchema.safeParse(saved).success).toBe(true);
    expect(storedEvaluationSchema.safeParse({ ...saved, score: "high" }).success).toBe(false);
    expect(storedEvaluationSchema.safeParse({ ...saved, sessionId: undefined }).success).toBe(false);

    const followUps = { sessionId: "s", followUps: [{ index: 0, question: "Q?" }] };
    expect(storedFollowUpsSchema.safeParse(followUps).success).toBe(true);
    expect(storedFollowUpsSchema.safeParse([{ index: 0, question: "Q?" }]).success).toBe(false);
    expect(storedFollowUpsSchema.safeParse({ ...followUps, followUps: [{ index: "0" }] }).success).toBe(false);
  });
});

describe("followUpGradeSchema", () => {
  it("accepts a 1-4 score with feedback and an ideal answer", () => {
    expect(followUpGradeSchema.parse({ score: 2, feedback: "f", idealAnswer: "i" }).score).toBe(2);
    expect(followUpGradeSchema.safeParse({ score: 0, feedback: "f", idealAnswer: "i" }).success).toBe(false);
  });
});

describe("double-escaped newlines in the model's text", () => {
  // What the model sometimes writes: the two characters backslash and n instead of a line break.
  const escaped = "Good start.\\n\\n- Add a cache\\n- Shard by user";
  const fixed = "Good start.\n\n- Add a cache\n- Shard by user";

  it("become line breaks in every free-text field of an evaluation", () => {
    const out = parseEvaluationOutput(
      {
        ...valid(),
        summary: escaped,
        dimensions: valid().dimensions.map((d) => ({ ...d, justification: escaped })),
        keyPoints: valid().keyPoints.map((k) => ({ ...k, reason: escaped })),
        strengths: [escaped],
        gaps: [{ title: escaped, detail: escaped, severity: "minor" }],
        validAlternatives: [{ title: escaped, detail: escaped }],
        followUpQuestions: [escaped, "Q2?", "Q3?"],
      },
      IDS,
    );
    expect(out.summary).toBe(fixed);
    expect(out.dimensions.every((d) => d.justification === fixed)).toBe(true);
    expect(out.keyPoints.every((k) => k.reason === fixed)).toBe(true);
    expect([out.strengths[0], out.gaps[0].title, out.gaps[0].detail, out.validAlternatives[0].detail]).toEqual([
      fixed,
      fixed,
      fixed,
      fixed,
    ]);
    expect(out.followUpQuestions[0]).toBe(fixed);
  });

  it("become line breaks in a follow-up grade, also when read back from a saved file", () => {
    expect(followUpGradeSchema.parse({ score: 3, feedback: escaped, idealAnswer: escaped })).toMatchObject({
      feedback: fixed,
      idealAnswer: fixed,
    });
    const stored = storedFollowUpsSchema.parse({
      sessionId: "s",
      followUps: [{ index: 0, question: "Q?", answer: "a\\nb", grade: { score: 3, feedback: escaped, idealAnswer: "i" } }],
    });
    expect(stored.followUps[0].grade?.feedback).toBe(fixed);
    // The candidate's own answer is theirs: left as typed.
    expect(stored.followUps[0].answer).toBe("a\\nb");
  });

  it("are left alone in text that already has real line breaks or none to fix", () => {
    const mixed = "Use `split('\\n')` here.\nThen batch.";
    expect(followUpGradeSchema.parse({ score: 3, feedback: mixed, idealAnswer: "One line." })).toMatchObject({
      feedback: mixed,
      idealAnswer: "One line.",
    });
  });
});
