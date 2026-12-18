import { DIMENSIONS, type EvaluationResult, type RubricScore } from "../types";

/** A complete, valid evaluation result for tests; override any field. */
export function evaluationResult(overrides: Partial<EvaluationResult> = {}): EvaluationResult {
  return {
    summary: "A reasonable design.",
    verdict: "hire",
    dimensions: DIMENSIONS.map((d, i) => ({ id: d.id, score: ((i % 4) + 1) as RubricScore, justification: `Why ${d.id}.` })),
    keyPoints: [
      { id: "kp-a", status: "covered", reason: "Drawn." },
      { id: "kp-b", status: "partial", reason: "Mentioned." },
      { id: "kp-c", status: "missing", reason: "Absent." },
    ],
    strengths: ["Clear read path."],
    gaps: [{ title: "No replication", detail: "Single point of failure.", severity: "major" }],
    validAlternatives: [],
    followUpQuestions: ["How do you handle a hot key?"],
    score: 64,
    model: "sonnet",
    sessionId: "session-1",
    createdAt: "2026-12-18T10:02:00.000Z",
    durationMs: 95_000,
    ...overrides,
  };
}
