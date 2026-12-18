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

  it("leaves dimensions without a shortcomings list alone", () => {
    const legacy = evaluationResult();
    const out = backShortcomings(legacy, keyPoints);
    expect(out.dimensions).toEqual(legacy.dimensions);
    expect(out.unbackedShortcomings).toEqual([]);
  });
});
