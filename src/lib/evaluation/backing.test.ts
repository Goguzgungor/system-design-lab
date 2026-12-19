import { describe, expect, it } from "vitest";
import { evaluationResult } from "./__fixtures__/evaluation-result";
import { backShortcomings } from "./backing";
import { DIMENSIONS } from "./types";

const keyPoints = [
  { id: "kp-a", title: "Ordered per conversation" },
  { id: "kp-b", title: "Receipts as watermarks" },
];

function output(shortcomings: { what: string; basis: string }[]) {
  return evaluationResult({
    dimensions: DIMENSIONS.map((d, i) => ({
      id: d.id,
      score: 2,
      justification: "j",
      shortcomings: i === 0 ? shortcomings : [],
    })),
    gaps: [
      { keyPoint: "kp-a", title: "No fencing of the seq owner", detail: "d", severity: "major" },
      { keyPoint: "general", title: "Few clarifying questions", detail: "d", severity: "minor" },
    ],
  });
}

describe("backShortcomings", () => {
  it("keeps a shortcoming backed by a key point id or a gap title, and labels its basis", () => {
    const out = backShortcomings(
      output([
        { what: "No fencing", basis: "kp-a" },
        // Case, spacing and quote marks around the title are the model's.
        { what: "Barely scoped", basis: " `few  clarifying questions`. " },
      ]),
      keyPoints,
    );
    expect(out.dimensions[0].shortcomings).toEqual([
      { what: "No fencing", basis: "kp-a", basisLabel: "Key point: Ordered per conversation" },
      { what: "Barely scoped", basis: "Few clarifying questions", basisLabel: "Gap: Few clarifying questions" },
    ]);
    expect(out.unbackedShortcomings).toEqual([]);
  });

  it("drops a shortcoming with no such key point or gap and records it, so it never shows or counts as a gap", () => {
    const out = backShortcomings(
      output([
        { what: "No Redis sizing", basis: "Redis cluster sizing" },
        { what: "No deploy drains", basis: "kp-z" },
        { what: "No fencing", basis: "kp-a" },
      ]),
      keyPoints,
    );
    expect(out.dimensions[0].shortcomings?.map((s) => s.what)).toEqual(["No fencing"]);
    expect(out.unbackedShortcomings).toEqual([
      { dimension: "requirements", what: "No Redis sizing", basis: "Redis cluster sizing" },
      { dimension: "requirements", what: "No deploy drains", basis: "kp-z" },
    ]);
  });

  it("records each dimension scored below 4 that has no backed shortcoming left to explain it", () => {
    const base = output([]);
    const out = backShortcomings(
      {
        ...base,
        dimensions: base.dimensions.map((d, i) => ({
          ...d,
          score: ([2, 3, 4, 1, 2, 3, 2] as const)[i],
          shortcomings: [
            [{ what: "Backed", basis: "kp-a" }],
            [{ what: "Beyond the bar only", basis: "Redis sizing" }],
            [],
            [],
            [{ what: "Backed by a gap", basis: "Few clarifying questions" }],
            [],
            [],
          ][i],
        })),
      },
      keyPoints,
    );
    // requirements (2) and scalability (2) are explained; api-data-model scored 4 needs nothing; estimation's
    // only shortcoming was unbacked.
    expect(out.unexplainedScores).toEqual([
      { dimension: "estimation", score: 3 },
      { dimension: "architecture", score: 1 },
      { dimension: "reliability", score: 3 },
      { dimension: "tradeoffs", score: 2 },
    ]);
  });

  it("records a backed shortcoming whose key point the same evaluation marked covered", () => {
    const base = output([]);
    const out = backShortcomings(
      {
        ...base,
        keyPoints: [
          { id: "kp-a", status: "covered", reason: "Drawn." },
          { id: "kp-b", status: "partial", reason: "Mentioned." },
        ],
        dimensions: base.dimensions.map((d, i) => ({
          ...d,
          shortcomings:
            i === 0
              ? [
                  { what: "No fencing", basis: "kp-a" },
                  { what: "Receipts are vague", basis: "kp-b" },
                  { what: "Barely scoped", basis: "Few clarifying questions" },
                ]
              : i === 1
                ? [{ what: "Still no fencing", basis: "`KP-A`." }]
                : [],
        })),
      },
      keyPoints,
    );
    // The shortcomings stay (they are backed); the contradiction with the assessment is only recorded.
    expect(out.dimensions[0].shortcomings).toHaveLength(3);
    expect(out.shortcomingsOnCoveredKeyPoints).toEqual([
      { dimension: "requirements", what: "No fencing", basis: "kp-a" },
      { dimension: "estimation", what: "Still no fencing", basis: "kp-a" },
    ]);
  });

  it("keeps a shortcoming on a covered key point that came after a prompt as backed, and no contradiction", () => {
    const base = output([]);
    const out = backShortcomings(
      {
        ...base,
        keyPoints: [
          { id: "kp-a", status: "covered", prompted: true, reason: "Added once the interviewer named the dual write." },
          { id: "kp-b", status: "covered", prompted: false, reason: "Drawn." },
        ],
        dimensions: base.dimensions.map((d, i) => ({
          ...d,
          score: i === 5 ? 3 : 4,
          shortcomings:
            i === 5
              ? [
                  { what: "Outbox raised only after the interviewer pointed it out", basis: "kp-a" },
                  { what: "Receipts are vague", basis: "kp-b" },
                ]
              : [],
        })),
      },
      keyPoints,
    );
    // Both are backed (the reliability score of 3 is explained); only the unprompted one contradicts the
    // covered status.
    expect(out.dimensions[5].shortcomings).toEqual([
      {
        what: "Outbox raised only after the interviewer pointed it out",
        basis: "kp-a",
        basisLabel: "Key point: Ordered per conversation",
      },
      { what: "Receipts are vague", basis: "kp-b", basisLabel: "Key point: Receipts as watermarks" },
    ]);
    expect(out.unbackedShortcomings).toEqual([]);
    expect(out.unexplainedScores).toEqual([]);
    expect(out.shortcomingsOnCoveredKeyPoints).toEqual([{ dimension: "reliability", what: "Receipts are vague", basis: "kp-b" }]);
  });

  it("leaves dimensions without a shortcomings list alone", () => {
    const legacy = evaluationResult();
    const out = backShortcomings(legacy, keyPoints);
    expect(out.dimensions).toEqual(legacy.dimensions);
    expect(out.unbackedShortcomings).toEqual([]);
    // Saved before shortcomings existed: there was nothing to explain a score with.
    expect(out.unexplainedScores).toEqual([]);
    expect(out.shortcomingsOnCoveredKeyPoints).toEqual([]);
  });
});
