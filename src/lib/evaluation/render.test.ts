import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseQuestion } from "@/lib/content/parse";
import { renderEvaluationMarkdown } from "./render";
import { DIMENSIONS, type EvaluationResult } from "./types";

const fixture = path.resolve(import.meta.dirname, "../content/__fixtures__/content/questions/url-shortener.md");
const question = parseQuestion("url-shortener.md", fs.readFileSync(fixture, "utf8")).value!;

const result: EvaluationResult = {
  summary: "Good read path, weak on reliability.",
  verdict: "no-hire",
  dimensions: DIMENSIONS.map((d) => ({ id: d.id, score: 2, justification: `Weak | ${d.id}\nsecond line` })),
  keyPoints: [{ id: "point-1", status: "partial", reason: "Mentioned but not sized." }],
  strengths: ["Caches redirects."],
  gaps: [{ title: "Single database", detail: "No replicas.", severity: "critical" }],
  validAlternatives: [],
  followUpQuestions: ["How would you shard?", "What about expiry?", "Hot links?"],
  score: 37,
  model: "sonnet",
  sessionId: "s",
  createdAt: "2026-12-18T10:00:00.000Z",
  durationMs: 61_000,
};

describe("renderEvaluationMarkdown", () => {
  const md = renderEvaluationMarkdown(result, question);

  it("renders the headline, every dimension and key point titles from the question", () => {
    expect(md).toMatch(/^# Evaluation: Design a URL Shortener/);
    expect(md).toContain("**Score:** 37/100");
    expect(md).toContain("**Verdict:** No hire");
    for (const d of DIMENSIONS) expect(md).toContain(d.label);
    expect(md).toContain("Point 1");
    expect(md).toContain("Point 6");
    expect(md).toContain("Single database");
    expect(md).toContain("1. How would you shard?");
  });

  it("keeps table cells on one line and escapes pipes", () => {
    expect(md).toContain("Weak \\| requirements second line");
  });

  it("marks key points the evaluator did not assess as missing", () => {
    expect(md).toMatch(/Point 2.*Missing/);
  });
});
