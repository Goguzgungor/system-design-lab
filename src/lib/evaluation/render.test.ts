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

  it("leaves out evidence and the beyond-the-bar section for an evaluation saved before they existed", () => {
    expect(md).toContain("| Key point | Weight | Status | Reason |");
    expect(md).not.toContain("Evidence");
    expect(md).not.toContain("Beyond the bar");
  });
});

describe("renderEvaluationMarkdown with evidence", () => {
  const md = renderEvaluationMarkdown(
    {
      ...result,
      keyPoints: [
        { id: "point-1", evidence: "GET /v1/links/{code} | 302", status: "partial", reason: "Mentioned but not sized." },
        { id: "point-3", evidence: "", status: "missing", reason: "Nothing on expiry." },
      ],
      gaps: [
        { title: "Single database", evidence: "one Postgres", detail: "No replicas.", severity: "critical" },
        { title: "No rate limit", evidence: "", detail: "Creation is open.", severity: "minor" },
      ],
      beyondTheBar: [{ title: "Bijective scrambling", detail: "Reference-only; not expected in 35 minutes." }],
    },
    question,
  );

  it("quotes the candidate's words for each key point and gap, or says nothing was found", () => {
    expect(md).toContain("| Key point | Weight | Status | Evidence | Reason |");
    expect(md).toMatch(/Point 1 \| \d \| Partial \| “GET \/v1\/links\/\{code\} \\\| 302” \| Mentioned but not sized\. \|/);
    expect(md).toMatch(/Point 3 \| \d \| Missing \| Not found in the notes or diagram \| Nothing on expiry\. \|/);
    // Not assessed at all: no evidence either.
    expect(md).toMatch(/Point 2 \| \d \| Missing \| – \|/);
    expect(md).toContain("- **Single database** (critical): No replicas.\n  - You wrote: “one Postgres”");
    expect(md).toContain("- **No rate limit** (minor): Creation is open.\n  - Not found in the notes or diagram.");
  });

  it("lists depth beyond the bar in its own section, after the gaps", () => {
    expect(md).toContain("## Beyond the bar");
    expect(md).toContain("- **Bijective scrambling**: Reference-only; not expected in 35 minutes.");
    expect(md.indexOf("## Gaps")).toBeLessThan(md.indexOf("## Beyond the bar"));
  });
});
