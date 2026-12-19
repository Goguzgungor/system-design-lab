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

  it("quotes the candidate's words under a gap, or says nothing was found", () => {
    const html = renderToStaticMarkup(
      <EvaluationReport
        result={evaluationResult({
          gaps: [
            {
              title: "Coarse cursor",
              evidence: "(user_id, device_id) -> last_delivered_seq",
              verbatim: true,
              detail: "d",
              severity: "major",
            },
            { title: "No push", evidence: "", detail: "d", severity: "minor" },
          ],
        })}
      />,
    );
    expect(html).toMatch(/You wrote:[\s\S]*“\(user_id, device_id\) -&gt; last_delivered_seq”/);
    expect(html).toContain("The interviewer found nothing on this in your notes or diagram.");
  });

  it("says nothing was found in the interview either when the evaluation graded one", () => {
    const html = renderToStaticMarkup(
      <EvaluationReport
        result={evaluationResult({ gradedInterview: true, gaps: [{ title: "No push", evidence: "", detail: "d", severity: "minor" }] })}
      />,
    );
    expect(html).toContain("The interviewer found nothing on this in your notes, diagram or interview.");
    expect(html).not.toContain("in your notes or diagram");
  });

  it("shows a quote that is not word for word in the candidate's text as a paraphrase, without quote marks", () => {
    const html = renderToStaticMarkup(
      <EvaluationReport
        result={evaluationResult({
          gaps: [{ title: "Unfenced", evidence: "the counter has an owner", verbatim: false, detail: "d", severity: "major" }],
        })}
      />,
    );
    expect(html).toContain("Interviewer&#x27;s paraphrase:");
    expect(html).toContain("the counter has an owner");
    expect(html).not.toContain("You wrote");
    expect(html).not.toContain("“the counter has an owner”");
  });

  it("labels a quote of what the candidate said in the interview “You said”", () => {
    const html = renderToStaticMarkup(
      <EvaluationReport
        result={evaluationResult({
          gaps: [
            { title: "Spoken", evidence: "Kafka, then Flink", verbatim: true, quotedFrom: "said", detail: "d", severity: "minor" },
            { title: "Written", evidence: "one Postgres", verbatim: true, quotedFrom: "written", detail: "d", severity: "major" },
          ],
        })}
      />,
    );
    expect(html).toMatch(/You said:[\s\S]*“Kafka, then Flink”/);
    expect(html).toMatch(/You wrote:[\s\S]*“one Postgres”/);
    expect(html.split("You said:").length - 1).toBe(1);
    expect(html.split("You wrote:").length - 1).toBe(1);
  });

  it("says when grading went without a conversation thread that couldn't be read, and nothing otherwise", () => {
    const html = renderToStaticMarkup(<EvaluationReport result={evaluationResult({ unreadableThreads: ["interview"] })} />);
    expect(html).toContain("The interview conversation couldn&#x27;t be read, so this evaluation didn&#x27;t include it.");
    expect(html).not.toContain("discussion with the interviewer couldn");
    const both = renderToStaticMarkup(
      <EvaluationReport result={evaluationResult({ unreadableThreads: ["interview", "debrief"] })} />,
    );
    expect(both).toContain("The discussion with the interviewer couldn&#x27;t be read, so this evaluation didn&#x27;t include it.");
    expect(renderToStaticMarkup(<EvaluationReport result={evaluationResult()} />)).not.toContain("couldn&#x27;t be read");
  });

  it("lists depth beyond the bar apart from the gaps, saying the interviewer is told not to count it", () => {
    const html = renderToStaticMarkup(
      <EvaluationReport
        result={evaluationResult({ beyondTheBar: [{ title: "joined_seq column", detail: "Reference-only detail." }] })}
      />,
    );
    expect(html).toContain("Beyond the bar");
    expect(html).toContain("joined_seq column");
    expect(html).toContain("Reference-only detail.");
    expect(html).toContain("the interviewer is told not to count these against your score");
    // Only the "Held back by" lines are filtered in code; the scores are the model's.
    expect(html).not.toMatch(/not counted against your score/);
    expect(html.indexOf("Gaps")).toBeLessThan(html.indexOf("Beyond the bar"));
  });

  it("lists what held a dimension back, each with the key point or gap that backs it", () => {
    const html = renderToStaticMarkup(
      <EvaluationReport
        result={evaluationResult({
          dimensions: evaluationResult().dimensions.map((d) =>
            d.id === "reliability"
              ? {
                  ...d,
                  shortcomings: [
                    { what: "No fencing of the seq owner", basis: "kp-a", basisLabel: "Key point: Ordered sends" },
                    { what: "No failover", basis: "No replication", basisLabel: "Gap: No replication" },
                  ],
                }
              : { ...d, shortcomings: [] },
          ),
        })}
      />,
    );
    expect(html.split("Held back by").length - 1).toBe(1);
    expect(html).toContain("No fencing of the seq owner");
    expect(html).toContain("Key point: Ordered sends");
    expect(html).toContain("Gap: No replication");
    expect(html.indexOf("Why reliability.")).toBeLessThan(html.indexOf("No fencing of the seq owner"));
  });

  it("renders an evaluation saved before evidence, the beyond-the-bar list and shortcomings existed", () => {
    // evaluationResult() has none of them: no evidence on gaps, no beyondTheBar, no shortcomings.
    const html = renderToStaticMarkup(<EvaluationReport result={evaluationResult()} />);
    expect(html).toContain("No replication");
    expect(html).not.toContain("You wrote");
    expect(html).not.toContain("The interviewer found nothing on this in your notes or diagram.");
    expect(html).not.toContain("Beyond the bar");
    expect(html).not.toContain("Held back by");
  });

  it("leaves the beyond-the-bar section out when it is empty", () => {
    const html = renderToStaticMarkup(<EvaluationReport result={evaluationResult({ beyondTheBar: [] })} />);
    expect(html).not.toContain("Beyond the bar");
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
