import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { evaluationResult } from "@/lib/evaluation/__fixtures__/evaluation-result";
import { DIMENSIONS } from "@/lib/evaluation/types";
import { EvaluationReport, ScoreRing } from "./evaluation-report";

describe("EvaluationReport", () => {
  it("shows score ring, verdict, summary, dimensions, strengths, gaps by severity and alternatives", () => {
    const result = evaluationResult({
      gaps: [
        { title: "Gap minor", detail: "d", severity: "minor" },
        { title: "Gap critical", detail: "d", severity: "critical" },
        { title: "Gap major", detail: "d", severity: "major" },
      ],
      validAlternatives: [{ title: "Hash-based codes", detail: "Valid instead of a counter." }],
    });
    const html = renderToStaticMarkup(<EvaluationReport result={result} />);
    expect(html).toContain('aria-label="Score 64 of 100"');
    expect(html).toContain("Hire");
    expect(html).toContain("A reasonable design.");
    for (const d of DIMENSIONS) expect(html).toContain(d.label.replace("&", "&amp;"));
    expect(html).toContain('role="meter"');
    expect(html).toContain("Why requirements.");
    expect(html).toContain("Clear read path.");
    const order = ["Gap critical", "Gap major", "Gap minor"].map((t) => html.indexOf(t));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(html).toContain("Hash-based codes");
    expect(html).toContain("sonnet");
  });

  it("renders the summary and the justifications as Markdown", () => {
    const html = renderToStaticMarkup(
      <EvaluationReport
        result={evaluationResult({
          summary: "Good **read path**.\n\n- Add a cache",
          dimensions: evaluationResult().dimensions.map((d) => ({ ...d, justification: "Uses `Redis`." })),
        })}
      />,
    );
    expect(html).toMatch(/<strong[^>]*>read path<\/strong>/);
    expect(html).toMatch(/<li[^>]*>Add a cache<\/li>/);
    expect(html).toMatch(/<code[^>]*>Redis<\/code>/);
  });

  it("links a gap to the library components it names", () => {
    const html = renderToStaticMarkup(
      <EvaluationReport
        result={evaluationResult({
          gaps: [{ title: "No Rate Limiter", detail: "Put a cache in front of the database.", severity: "major" }],
        })}
      />,
    );
    expect(html).toMatch(/<a[^>]*href="\/components#rate-limiter"[^>]*>Rate Limiter<\/a>/);
    expect(html).toMatch(/<a[^>]*href="\/components#cache"[^>]*>Cache<\/a>/);
  });

  it("says when there is nothing to list", () => {
    const html = renderToStaticMarkup(
      <EvaluationReport result={evaluationResult({ strengths: [], gaps: [], validAlternatives: [] })} />,
    );
    expect(html.split("None noted.").length - 1).toBe(2);
    expect(html).toContain("No departures from the reference to call out.");
  });
});

describe("ScoreRing", () => {
  it("rounds and clamps the score to 0–100", () => {
    expect(renderToStaticMarkup(<ScoreRing score={63.6} verdict="hire" />)).toContain('aria-label="Score 64 of 100"');
    expect(renderToStaticMarkup(<ScoreRing score={140} verdict="strong-hire" />)).toContain('aria-label="Score 100 of 100"');
    const zero = renderToStaticMarkup(<ScoreRing score={-3} verdict="strong-no-hire" />);
    expect(zero).toContain('aria-label="Score 0 of 100"');
    // Only the track, no arc.
    expect(zero.split("<circle").length - 1).toBe(1);
  });
});
