import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { EvaluationSummary } from "@/lib/attempts/types";
import { evaluationResult } from "@/lib/evaluation/__fixtures__/evaluation-result";
import { DIMENSIONS, type EvaluationState } from "@/lib/evaluation/types";
import { EvaluationPanel } from "./evaluation-panel";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }) }));

const startedAt = "2026-12-18T10:00:00.000Z";
const running: EvaluationSummary = { status: "running", startedAt };
const failed: EvaluationSummary = {
  status: "error",
  startedAt,
  finishedAt: "2026-12-18T10:01:00.000Z",
  error: "claude timed out after 5 minutes",
};
const done: EvaluationSummary = {
  status: "done",
  startedAt,
  finishedAt: "2026-12-18T10:02:00.000Z",
  score: 64,
  verdict: "hire",
  model: "sonnet",
};

const FOLLOW_UPS = <p>FOLLOW-UPS SLOT</p>;

function render(state: EvaluationState, children: ReactNode = FOLLOW_UPS): string {
  return renderToStaticMarkup(
    <EvaluationPanel
      slug="url-shortener"
      attemptId="20261218-100657-dlmu"
      state={state}
      settings={{ evaluatorModel: "opus", feedbackLanguage: "en" }}
    >
      {children}
    </EvaluationPanel>,
  );
}

const previous = evaluationResult({ summary: "An earlier, stale summary." });

/** A <button> whose content (icons aside) ends with `label`. */
const button = (label: string) => new RegExp(`<button[^>]*>(?:(?!</button>)[\\s\\S])*${label}</button>`);

describe("EvaluationPanel", () => {
  it("offers to ask the interviewer when the attempt was never evaluated", () => {
    const html = render({ summary: null });
    expect(html).toMatch(button("Ask the interviewer"));
    expect(html).toContain("opus");
    expect(html).not.toContain("FOLLOW-UPS SLOT");
  });

  it("shows progress while running and never the result of an earlier run", () => {
    const html = render({ summary: running, result: previous });
    expect(html).toContain('aria-busy="true"');
    expect(html).toMatch(/reviewing your attempt/i);
    expect(html).not.toContain("An earlier, stale summary.");
    expect(html).not.toContain("FOLLOW-UPS SLOT");
    expect(html).not.toContain("Ask the interviewer");
  });

  it("shows the error with a retry; an earlier result only as the previous evaluation", () => {
    const html = render({ summary: failed, result: previous });
    expect(html).toContain("claude timed out after 5 minutes");
    expect(html).toMatch(button("Try again"));
    expect(html).toMatch(/<details[^>]*>\s*<summary[^>]*>[\s\S]*Previous evaluation/);
    expect(html).not.toContain("FOLLOW-UPS SLOT");
    expect(html.indexOf("An earlier, stale summary.")).toBeGreaterThan(html.indexOf("Previous evaluation"));
  });

  it("shows the finished evaluation: score ring, verdict, summary, dimensions, strengths, gaps by severity, alternatives", () => {
    const result = evaluationResult({
      gaps: [
        { title: "Gap minor", detail: "d", severity: "minor" },
        { title: "Gap critical", detail: "d", severity: "critical" },
        { title: "Gap major", detail: "d", severity: "major" },
      ],
      validAlternatives: [{ title: "Hash-based codes", detail: "Valid instead of a counter." }],
    });
    const html = render({ summary: done, result });
    expect(html).toContain('aria-label="Score 64 of 100"');
    expect(html).toContain("Hire");
    expect(html).toContain("A reasonable design.");
    for (const d of DIMENSIONS) expect(html).toContain(d.label.replace("&", "&amp;"));
    expect(html).toContain("Why requirements.");
    expect(html).toContain("Clear read path.");
    const order = ["Gap critical", "Gap major", "Gap minor"].map((t) => html.indexOf(t));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(html).toContain("Hash-based codes");
    expect(html).toContain("sonnet");
    expect(html).toMatch(button("Run again"));
    expect(html).toContain("FOLLOW-UPS SLOT");
  });

  it("says so when a finished evaluation's details can't be read", () => {
    const html = render({ summary: done });
    expect(html).toMatch(/couldn(?:'|&#x27;)t be read/i);
    expect(html).toMatch(button("Run again"));
    expect(html).not.toContain("FOLLOW-UPS SLOT");
  });
});
