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
    expect(md).toContain("| Dimension | Score | Justification |\n");
  });
});

describe("renderEvaluationMarkdown with shortcomings", () => {
  const md = renderEvaluationMarkdown(
    {
      ...result,
      dimensions: DIMENSIONS.map((d) => ({
        id: d.id,
        score: 2,
        justification: `Weak ${d.id}.`,
        shortcomings:
          d.id === "reliability"
            ? [
                { what: "No replicas | single node", basis: "point-2", basisLabel: "Key point: Point 2" },
                { what: "No failover", basis: "Single database", basisLabel: "Gap: Single database" },
              ]
            : [],
      })),
    },
    question,
  );

  it("lists each dimension's backed shortcomings with what backs them, in one cell", () => {
    expect(md).toContain("| Dimension | Score | Justification | Shortcomings |");
    expect(md).toContain(
      "| Weak reliability. | No replicas \\| single node (Key point: Point 2); No failover (Gap: Single database) |",
    );
    expect(md).toMatch(/\| Weak requirements\. \| – \|/);
  });
});

describe("renderEvaluationMarkdown with evidence", () => {
  const md = renderEvaluationMarkdown(
    {
      ...result,
      keyPoints: [
        {
          id: "point-1",
          evidence: "GET /v1/links/{code} | 302",
          verbatim: true,
          status: "partial",
          reason: "Mentioned but not sized.",
        },
        { id: "point-3", evidence: "", status: "missing", reason: "Nothing on expiry." },
        { id: "point-4", evidence: "", status: "covered", reason: "Covered without a quote." },
        { id: "point-5", evidence: "codes are random", verbatim: false, status: "partial", reason: "Paraphrased." },
      ],
      gaps: [
        { title: "Single database", evidence: "one\n  Postgres", verbatim: true, detail: "No replicas.", severity: "critical" },
        { title: "No rate limit", evidence: "", detail: "Creation is open.", severity: "minor" },
        { title: "Weak expiry", evidence: "links expire", verbatim: false, detail: "No sweeper.", severity: "minor" },
      ],
      beyondTheBar: [{ title: "Bijective scrambling", detail: "Reference-only; not expected in 35 minutes." }],
    },
    question,
  );

  it("quotes the candidate's words for each key point and gap, or says nothing was found", () => {
    expect(md).toContain("| Key point | Weight | Status | Evidence | Reason |");
    expect(md).toMatch(/Point 1 \| \d \| Partial \| “GET \/v1\/links\/\{code\} \\\| 302” \| Mentioned but not sized\. \|/);
    expect(md).toMatch(/Point 3 \| \d \| Missing \| The interviewer found nothing on this in the notes or diagram \| Nothing on expiry\. \|/);
    // Not assessed at all: no evidence either.
    expect(md).toMatch(/Point 2 \| \d \| Missing \| – \|/);
    // A quote that ran over lines stays on the list item's line.
    expect(md).toContain("- **Single database** (critical): No replicas.\n  - You wrote: “one Postgres”\n");
    expect(md).toContain("- **No rate limit** (minor): Creation is open.\n  - The interviewer found nothing on this in the notes or diagram.");
  });

  it("says nothing was found in the interview either when the evaluation graded one", () => {
    const graded = renderEvaluationMarkdown(
      {
        ...result,
        gradedInterview: true,
        keyPoints: [{ id: "point-3", evidence: "", status: "missing", reason: "Nothing on expiry." }],
        gaps: [{ title: "No rate limit", evidence: "", detail: "Creation is open.", severity: "minor" }],
      },
      question,
    );
    expect(graded).toMatch(/Point 3 \| \d \| Missing \| The interviewer found nothing on this in the notes, diagram or interview \|/);
    expect(graded).toContain("  - The interviewer found nothing on this in the notes, diagram or interview.");
    expect(graded).not.toContain("in the notes or diagram");
  });

  it("shows a quote that is not in the candidate's text as the interviewer's paraphrase", () => {
    expect(md).toMatch(/Point 5 \| \d \| Partial \| Interviewer's paraphrase: codes are random \| Paraphrased\. \|/);
    expect(md).toContain("- **Weak expiry** (minor): No sweeper.\n  - Interviewer's paraphrase: links expire");
    expect(md).not.toContain("“links expire”");
  });

  it("never says nothing was found next to a covered or partial key point", () => {
    expect(md).toMatch(/Point 4 \| \d \| Covered \| – \| Covered without a quote\. \|/);
  });

  it("labels a quote of what the candidate said in the interview as said, not written", () => {
    const said = renderEvaluationMarkdown(
      {
        ...result,
        keyPoints: [
          { id: "point-1", evidence: "Kafka, then Flink", verbatim: true, quotedFrom: "said", status: "covered", reason: "Said." },
          { id: "point-2", evidence: "one Postgres", verbatim: true, quotedFrom: "written", status: "partial", reason: "Written." },
        ],
        gaps: [
          { title: "Thin", evidence: "salt and retry", verbatim: true, quotedFrom: "said", detail: "No sizing.", severity: "minor" },
          { title: "Single", evidence: "one Postgres", verbatim: true, quotedFrom: "written", detail: "No replicas.", severity: "major" },
        ],
      },
      question,
    );
    expect(said).toMatch(/Point 1 \| \d \| Covered \| You said: “Kafka, then Flink” \| Said\. \|/);
    expect(said).toMatch(/Point 2 \| \d \| Partial \| “one Postgres” \| Written\. \|/);
    expect(said).toContain("- **Thin** (minor): No sizing.\n  - You said: “salt and retry”");
    expect(said).toContain("- **Single** (major): No replicas.\n  - You wrote: “one Postgres”");
  });

  it("labels a key point the candidate addressed only after the interviewer's prompt", () => {
    const prompted = renderEvaluationMarkdown(
      {
        ...result,
        gradedInterview: true,
        keyPoints: [
          { id: "point-1", evidence: "an outbox table", verbatim: true, quotedFrom: "said", status: "covered", prompted: true, reason: "After the dual write was named." },
          { id: "point-2", evidence: "hold for 10 min", verbatim: true, status: "partial", prompted: true, reason: "After the hold was asked about." },
          { id: "point-3", evidence: "retries are idempotent", verbatim: true, status: "covered", prompted: false, reason: "Their own." },
        ],
      },
      question,
    );
    expect(prompted).toMatch(/Point 1 \| \d \| Covered \(after a prompt\) \| You said: “an outbox table” \|/);
    expect(prompted).toMatch(/Point 2 \| \d \| Partial \(after a prompt\) \| “hold for 10 min” \|/);
    expect(prompted).toMatch(/Point 3 \| \d \| Covered \| “retries are idempotent” \|/);
    expect(prompted.split("after a prompt").length - 1).toBe(2);
    // Saved before it was recorded, or without a conversation: no label.
    expect(md).not.toContain("after a prompt");
  });

  it("says when a conversation thread couldn't be read for the evaluation, and nothing otherwise", () => {
    const unread = renderEvaluationMarkdown({ ...result, unreadableThreads: ["interview", "debrief"] }, question);
    expect(unread).toContain("> The interview conversation couldn't be read, so this evaluation didn't include it.");
    expect(unread).toContain("> The discussion with the interviewer couldn't be read, so this evaluation didn't include it.");
    expect(unread.indexOf("couldn't be read")).toBeLessThan(unread.indexOf("## Dimensions"));
    expect(md).not.toContain("couldn't be read");
  });

  it("lists depth beyond the bar in its own section, after the gaps", () => {
    expect(md).toContain("## Beyond the bar");
    expect(md).toContain("- **Bijective scrambling**: Reference-only; not expected in 35 minutes.");
    expect(md.indexOf("## Gaps")).toBeLessThan(md.indexOf("## Beyond the bar"));
  });

  it("keeps a multi-paragraph text inside its list item: blank lines collapse and continuation lines are indented", () => {
    const messy: EvaluationResult = {
      ...result,
      strengths: ["Caches redirects.\n\nAlso batches writes."],
      gaps: [{ title: "Single database", detail: "No replicas.\n\n\nNo failover either.\n- not a sub-list", severity: "critical" }],
      beyondTheBar: [{ title: "Geo DNS", detail: "One line.\n\nAnother." }],
      validAlternatives: [{ title: "Base62", detail: "Counter.\n\nOr hash." }],
      followUpQuestions: ["How would you shard?\n\nBy what key?"],
    };
    const out = renderEvaluationMarkdown(messy, question);
    expect(out).toContain("- Caches redirects.\n  Also batches writes.");
    expect(out).toContain("- **Single database** (critical): No replicas.\n  No failover either.\n  - not a sub-list");
    expect(out).toContain("- **Geo DNS**: One line.\n  Another.");
    expect(out).toContain("- **Base62**: Counter.\n  Or hash.");
    expect(out).toContain("1. How would you shard?\n   By what key?");
    // No blank line inside any list: every line after "## Strengths" up to the next heading is part of it.
    expect(out).not.toMatch(/Caches redirects\.\n\n/);
  });
});
