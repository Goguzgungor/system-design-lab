import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EvaluatorCheck } from "@/components/evaluator-status";
import type { EvaluationSummary } from "@/lib/attempts/types";
import { evaluationResult } from "@/lib/evaluation/__fixtures__/evaluation-result";
import { DIMENSIONS, type EvaluationState } from "@/lib/evaluation/types";
import { EvaluationPanel, confirmCopy } from "./evaluation-panel";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }) }));
// A static render has no clock (useNow ticks in an effect); a test sets one to see the running time.
const clock = vi.hoisted(() => ({ now: null as number | null }));
vi.mock("@/hooks/use-now", () => ({ useNow: (active: boolean) => (active ? clock.now : null) }));
// A static render never finishes the status check (it runs in an effect); a test sets the outcome to see it.
const evaluator = vi.hoisted(() => ({ check: { state: "checking" } as EvaluatorCheck }));
vi.mock("@/components/evaluator-status", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/evaluator-status")>()),
  useEvaluatorStatus: () => ({
    check: evaluator.check,
    unavailable: evaluator.check.state === "checked" && !evaluator.check.status.available,
    retry: () => {},
  }),
}));
afterEach(() => {
  clock.now = null;
  evaluator.check = { state: "checking" };
});

const startedAt = "2026-12-18T10:00:00.000Z";
const running: EvaluationSummary = { status: "running", startedAt };
const failed: EvaluationSummary = {
  status: "error",
  startedAt,
  finishedAt: "2026-12-18T10:01:00.000Z",
  error: "claude timed out after 10 minutes",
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

function render(
  state: EvaluationState,
  children: ReactNode = FOLLOW_UPS,
  { empty = false, model = "opus", timeoutMs = 600_000 } = {},
): string {
  return renderToStaticMarkup(
    <EvaluationPanel
      slug="url-shortener"
      attemptId="20261218-100657-dlmu"
      state={state}
      settings={{ evaluatorModel: model, feedbackLanguage: "en" }}
      timeoutMs={timeoutMs}
      empty={empty}
    >
      {children}
    </EvaluationPanel>,
  );
}

const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'");

const previous = evaluationResult({ summary: "An earlier, stale summary." });

/** A <button> whose content (icons aside) ends with `label`. */
const button = (label: string) => new RegExp(`<button[^>]*>(?:(?!</button>)[\\s\\S])*${label}</button>`);

describe("EvaluationPanel", () => {
  it("offers to evaluate the attempt when it was never evaluated", () => {
    const html = render({ summary: null });
    // Not "Ask the interviewer": beside the debrief's "Discuss with the interviewer" it read like a chat.
    expect(html).toMatch(button("Evaluate my attempt"));
    expect(html).not.toContain("Ask the interviewer");
    expect(html).toContain("opus");
    expect(html).not.toContain("FOLLOW-UPS SLOT");
  });

  it("asks to confirm a start in the words of what started it", () => {
    expect(confirmCopy({ empty: false, fromDebrief: false, replaces: null })).toEqual({
      title: "Evaluate my attempt?",
      action: "Evaluate my attempt",
    });
    expect(confirmCopy({ empty: false, fromDebrief: false, replaces: "current" })).toEqual({
      title: "Run the evaluation again?",
      action: "Run again",
    });
    expect(confirmCopy({ empty: false, fromDebrief: true, replaces: "current" })).toEqual({
      title: "Re-evaluate with this discussion?",
      action: "Re-evaluate",
    });
    expect(confirmCopy({ empty: true, fromDebrief: false, replaces: null })).toEqual({
      title: "Evaluate an empty attempt?",
      action: "Evaluate anyway",
    });
  });

  it("checks the interviewer without naming the tool behind it", () => {
    const html = render({ summary: null });
    expect(text(html)).toContain("Checking the interviewer…");
    expect(html).not.toContain("Claude Code");
  });

  it("says the interviewer is ready, and who grades, without naming the tool or an AI", () => {
    evaluator.check = { state: "checked", status: { available: true, version: "2.1.347 (Claude Code)" } };
    const t = text(render({ summary: null }));
    expect(t).toContain("Interviewer ready");
    expect(t).toContain("The interviewer grades your diagram, your notes and what you said in the interview");
    expect(t).not.toMatch(/Claude|2\.1\.347|\bAI\b/);
    // The model stays: it is the setting the run will use.
    expect(t).toContain("Model opus");
  });

  it("still names the CLI to install when the interviewer can't run", () => {
    evaluator.check = { state: "checked", status: { available: false, error: 'claude CLI not found (tried "claude")' } };
    const html = render({ summary: null });
    expect(text(html)).toContain("Install Claude Code");
    expect(html).toMatch(/<button[^>]*disabled[^>]*>(?:(?!<\/button>)[\s\S])*Evaluate my attempt<\/button>/);
  });

  it("shows progress while running and never the result of an earlier run as the current one", () => {
    const html = render({ summary: running, result: previous });
    expect(html).toContain('aria-busy="true"');
    expect(html).toMatch(/reviewing your attempt/i);
    expect(html).not.toContain("An earlier, stale summary.");
    expect(html).not.toContain("FOLLOW-UPS SLOT");
    expect(html).not.toContain("Ask the interviewer");
  });

  it("keeps the previous evaluation at hand, collapsed, while a re-run runs", () => {
    const html = render({ summary: running, result: previous });
    expect(html).toMatch(/<details[^>]*>\s*<summary[^>]*>[\s\S]*Previous evaluation/);
    expect(text(html)).toContain("Previous evaluation64/100");
  });

  it("shows the error with a retry; an earlier result only as the previous evaluation, collapsed", () => {
    const html = render({ summary: failed, result: previous });
    expect(html).toContain("claude timed out after 10 minutes");
    expect(html).toMatch(button("Try again"));
    expect(html).toMatch(/<details[^>]*>\s*<summary[^>]*>[\s\S]*Previous evaluation/);
    expect(html).not.toContain("FOLLOW-UPS SLOT");
    // Its report is rendered once the details are opened.
    expect(html).not.toContain("An earlier, stale summary.");
  });

  it("suggests sonnet (in Settings) or a longer limit after a timeout", () => {
    const html = render({ summary: failed, result: previous });
    expect(html).toMatch(/<a[^>]*href="\/settings"[^>]*>Settings<\/a>/);
    expect(text(html)).toContain("CLAUDE_TIMEOUT_MS");
  });

  it("warns that an empty attempt has nothing to evaluate before asking the interviewer", () => {
    expect(text(render({ summary: null }, FOLLOW_UPS, { empty: true }))).toMatch(
      /Nothing was drawn, every note is blank and nothing was said in the interview/,
    );
    expect(text(render({ summary: null }))).not.toMatch(/Nothing was drawn/);
  });

  it("shows the finished evaluation's report, then the follow-ups", () => {
    const html = render({ summary: done, result: evaluationResult() });
    expect(html).toContain('aria-label="Score 64 of 100"');
    expect(html).toContain("A reasonable design.");
    for (const d of DIMENSIONS) expect(html).toContain(d.label.replace("&", "&amp;"));
    expect(html).toMatch(button("Run again"));
    expect(html.indexOf("FOLLOW-UPS SLOT")).toBeGreaterThan(html.indexOf("A reasonable design."));
  });

  it("gives honest timings: under a minute with sonnet, a few minutes with opus", () => {
    const timing = /under a minute with sonnet[^<]*opus can take a few minutes/i;
    expect(render({ summary: null })).toMatch(timing);
    expect(render({ summary: running })).toMatch(timing);
    expect(render({ summary: running })).not.toMatch(/one to three minutes|a minute or three/);
  });

  it("calls a run slow after three minutes with sonnet, after six with opus, by the run's model when known", () => {
    const slow = /Taking longer than usual/;
    clock.now = Date.parse(startedAt) + 4 * 60_000;
    expect(text(render({ summary: running }, FOLLOW_UPS, { model: "sonnet" }))).toMatch(slow);
    expect(text(render({ summary: running }))).not.toMatch(slow);
    // The run's own model wins over the settings (changed since it started).
    expect(text(render({ summary: { ...running, model: "sonnet" } }))).toMatch(slow);
    clock.now = Date.parse(startedAt) + 6 * 60_000;
    expect(text(render({ summary: running }))).toMatch(/Taking longer than usual\. A run is stopped after 10 min/);
  });

  it("suggests sonnet in the slow note only for a run that is not already on a fast model", () => {
    clock.now = Date.parse(startedAt) + 7 * 60_000;
    expect(text(render({ summary: running }))).toMatch(/or with sonnet, which is faster/);
    expect(text(render({ summary: running }, FOLLOW_UPS, { model: "sonnet" }))).not.toMatch(/faster/);
    expect(text(render({ summary: running }, FOLLOW_UPS, { model: "sonnet" }))).toMatch(/you can then try again\./);
    // The run's own model decides, not the settings'.
    expect(text(render({ summary: { ...running, model: "sonnet" } }))).not.toMatch(/faster/);
  });

  it("shows the slow note within a short CLI timeout, before the model's own threshold", () => {
    clock.now = Date.parse(startedAt) + 3 * 60_000;
    expect(text(render({ summary: running }, FOLLOW_UPS, { timeoutMs: 300_000 }))).toMatch(
      /Taking longer than usual\. A run is stopped after 5 min/,
    );
    expect(text(render({ summary: running }))).not.toMatch(/Taking longer/);
  });

  it("tells how to log in when a run failed for want of a login", () => {
    const html = render({
      summary: { ...failed, error: "claude exited with code 1: Invalid API key · Please run /login" },
    });
    expect(html).toContain("Invalid API key · Please run /login");
    expect(html.replace(/<[^>]+>/g, "")).toContain("Run claude in a terminal once to log in, then try again.");
  });

  it("adds no login fix to other failures", () => {
    expect(render({ summary: failed })).not.toMatch(/to log in/);
  });

  it("says so when a finished evaluation's details can't be read", () => {
    const html = render({ summary: done });
    expect(html).toMatch(/couldn(?:'|&#x27;)t be read/i);
    expect(html).toMatch(button("Run again"));
    expect(html).not.toContain("FOLLOW-UPS SLOT");
  });
});
