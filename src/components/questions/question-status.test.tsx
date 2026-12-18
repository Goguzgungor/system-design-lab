import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { QuestionStatusLabel } from "./question-status";

const html = (props: Parameters<typeof QuestionStatusLabel>[0]) => renderToStaticMarkup(<QuestionStatusLabel {...props} />);

describe("QuestionStatusLabel", () => {
  it("shows a solved question's best verdict and an amber Revisit when it is below Hire", () => {
    const out = html({ status: "solved", quality: { bestScore: 52, bestVerdict: "no-hire" } });
    expect(out).toContain("Solved");
    expect(out).toContain("No hire");
    expect(out).toContain("Revisit");
    expect(out).toContain("text-amber-500");
  });

  it("shows no Revisit for Hire or better", () => {
    const out = html({ status: "solved", quality: { bestScore: 78, bestVerdict: "hire" } });
    expect(out).toContain("Hire");
    expect(out).not.toContain("Revisit");
    expect(out).toContain("text-emerald-500");
  });

  it("says a solved question is not evaluated, muted, and nothing for one never started", () => {
    expect(html({ status: "solved" })).toContain("Not evaluated");
    expect(html({ status: "not-started" })).not.toContain("Not evaluated");
  });

  it("keeps a re-run's previous result: the quality passed in is what shows", () => {
    expect(html({ status: "solved", quality: { bestScore: 40, bestVerdict: "strong-no-hire" }, openAttempts: 1 })).toContain(
      "Strong no hire",
    );
  });
});
