import { describe, expect, it } from "vitest";
import type { EvaluationSummary } from "@/lib/attempts/types";
import { evaluationResult as result } from "./__fixtures__/evaluation-result";
import { DIMENSIONS, type FollowUp, type FollowUpGrading } from "./types";
import {
  cliErrorHint,
  dimensionRows,
  elapsedSeconds,
  evaluationView,
  evaluatorModelHint,
  evaluatorModelOptions,
  isFastModel,
  isGrading,
  isTakingLong,
  keyPointCoverage,
  mergeFollowUps,
  pollStep,
  sortGapsBySeverity,
  startConflictOutcome,
  submitConflictOutcome,
} from "./view";

const startedAt = "2026-12-18T10:00:00.000Z";
const running: EvaluationSummary = { status: "running", startedAt };
const failed: EvaluationSummary = { status: "error", startedAt, finishedAt: "2026-12-18T10:01:00.000Z", error: "boom" };
const done: EvaluationSummary = { status: "done", startedAt, finishedAt: "2026-12-18T10:02:00.000Z", score: 64, verdict: "hire" };

describe("pollStep", () => {
  it("keeps polling a running evaluation, quietly", () => {
    expect(pollStep({ summary: running }, null)).toEqual({ continue: true, refresh: false, toast: null, announced: null });
  });

  it("stops at a finished run, refreshes the page and announces the result once", () => {
    const first = pollStep({ summary: done, result: result() }, null);
    expect(first).toEqual({
      continue: false,
      refresh: true,
      toast: { tone: "success", title: "The interviewer's evaluation is ready", description: "64/100 · Hire" },
      announced: startedAt,
    });
    expect(pollStep({ summary: done }, first.announced)).toEqual({
      continue: false,
      refresh: true,
      toast: null,
      announced: startedAt,
    });
  });

  it("announces a failed run with its reason", () => {
    expect(pollStep({ summary: failed }, "2026-12-18T09:00:00.000Z")).toEqual({
      continue: false,
      refresh: true,
      toast: { tone: "error", title: "The evaluation failed", description: "boom" },
      announced: startedAt,
    });
  });

  it("stops without a toast when the evaluation is gone", () => {
    expect(pollStep({ summary: null }, null)).toEqual({ continue: false, refresh: true, toast: null, announced: null });
  });
});

describe("startConflictOutcome", () => {
  it("follows a run started elsewhere (another tab) instead of reporting the conflict", () => {
    const latest = { summary: running, result: result() };
    expect(startConflictOutcome(latest, "already running")).toEqual({ state: latest, startError: null });
  });

  it("shows the latest state and the conflict when nothing is running", () => {
    const latest = { summary: done, result: result() };
    expect(startConflictOutcome(latest, "A follow-up answer is being graded")).toEqual({
      state: latest,
      startError: "A follow-up answer is being graded",
    });
    expect(startConflictOutcome(null, "conflict")).toEqual({ state: null, startError: "conflict" });
  });
});

describe("mergeFollowUps", () => {
  const q = (index: number, answeredAt?: string): FollowUp =>
    answeredAt
      ? { index, question: `Q${index}`, answer: `A${index}@${answeredAt}`, grade: { score: 3, feedback: "f", idealAnswer: "i" }, answeredAt }
      : { index, question: `Q${index}` };

  it("takes the server's follow-ups, including ones answered elsewhere", () => {
    const server = [q(0, "2026-12-18T10:05:00.000Z"), q(1)];
    expect(mergeFollowUps(server, [])).toEqual(server);
  });

  it("keeps an answer graded here that the server data does not have yet", () => {
    const local = q(1, "2026-12-18T10:06:00.000Z");
    expect(mergeFollowUps([q(0), q(1)], [local])).toEqual([q(0), local]);
  });

  it("keeps whichever answer is newer when both have one", () => {
    const older = q(0, "2026-12-18T10:05:00.000Z");
    const newer = q(0, "2026-12-18T10:07:00.000Z");
    expect(mergeFollowUps([newer], [older])).toEqual([newer]);
    expect(mergeFollowUps([older], [newer])).toEqual([newer]);
  });

  const grading = (status: FollowUpGrading["status"], startedAt: string, extra: Partial<FollowUpGrading> = {}) => ({
    status,
    answer: "New answer",
    startedAt,
    ...extra,
  });

  it("keeps an answer being graded that a read from before it was submitted does not show", () => {
    const submitted: FollowUp = { ...q(1), grading: grading("running", "2026-12-18T10:06:00.000Z") };
    expect(mergeFollowUps([q(0), submitted], [q(0), q(1)])).toEqual([q(0), submitted]);
  });

  it("takes the grade, or the failure, that ended a grading", () => {
    const running: FollowUp = { ...q(1), grading: grading("running", "2026-12-18T10:06:00.000Z") };
    const graded = q(1, "2026-12-18T10:06:20.000Z");
    expect(mergeFollowUps([running], [graded])).toEqual([graded]);
    const failed: FollowUp = {
      ...q(1),
      grading: grading("error", "2026-12-18T10:06:00.000Z", { finishedAt: "2026-12-18T10:06:20.000Z", error: "boom" }),
    };
    expect(mergeFollowUps([running], [failed])).toEqual([failed]);
  });

  it("takes a grading the server read as failed (same start, no end) over the running one shown", () => {
    const running: FollowUp = { ...q(1), grading: grading("running", "2026-12-18T10:06:00.000Z") };
    const dead: FollowUp = { ...q(1), grading: grading("error", "2026-12-18T10:06:00.000Z", { error: "restarted" }) };
    expect(mergeFollowUps([running], [dead])).toEqual([dead]);
  });

  it("takes a new grading of an answered question over its grade", () => {
    const graded = q(1, "2026-12-18T10:05:00.000Z");
    const regrading: FollowUp = { ...graded, grading: grading("running", "2026-12-18T10:07:00.000Z") };
    expect(mergeFollowUps([graded], [regrading])).toEqual([regrading]);
    expect(mergeFollowUps([regrading], [graded])).toEqual([regrading]);
  });
});

describe("isGrading", () => {
  it("is true only while an answer is being graded", () => {
    const base: FollowUp = { index: 0, question: "Q" };
    expect(isGrading(base)).toBe(false);
    expect(isGrading({ ...base, grading: { status: "running", answer: "A", startedAt: "s" } })).toBe(true);
    expect(isGrading({ ...base, grading: { status: "error", answer: "A", startedAt: "s", error: "e" } })).toBe(false);
  });
});

describe("submitConflictOutcome", () => {
  const running: FollowUp = { index: 0, question: "Q", grading: { status: "running", answer: "A", startedAt: "s" } };

  it("follows a grading started elsewhere (another tab) instead of reporting the conflict", () => {
    expect(submitConflictOutcome([running], 0, "This answer is already being graded")).toBeNull();
  });

  it("reports the conflict when that follow-up is not being graded, or the latest state is unknown", () => {
    expect(submitConflictOutcome([{ index: 0, question: "Q" }], 0, "An evaluation is running")).toBe(
      "An evaluation is running",
    );
    expect(submitConflictOutcome([running], 1, "conflict")).toBe("conflict");
    expect(submitConflictOutcome(null, 0, "conflict")).toBe("conflict");
  });
});

describe("cliErrorHint", () => {
  it("asks to log in when the CLI says it is not logged in", () => {
    expect(cliErrorHint("claude exited with code 1: Invalid API key · Please run /login")).toBe("login");
    expect(cliErrorHint("Not logged in")).toBe("login");
    expect(cliErrorHint("Authentication failed (401)")).toBe("login");
    expect(cliErrorHint("OAuth token has expired")).toBe("login");
  });

  it("asks to install it only when the CLI itself can't be found", () => {
    expect(cliErrorHint('claude CLI not found (tried "claude")')).toBe("install");
    expect(cliErrorHint("spawn claude ENOENT")).toBe("install");
    // A missing attempt (an API 404) is not a missing CLI.
    expect(cliErrorHint("Attempt not found")).toBeNull();
    expect(cliErrorHint("There is no follow-up question 7")).toBeNull();
  });

  it("suggests a faster model or a longer limit after a timeout", () => {
    expect(cliErrorHint("timed out after 5 minutes")).toBe("timeout");
    expect(cliErrorHint("timed out after 90 seconds")).toBe("timeout");
  });

  it("has nothing to add otherwise", () => {
    expect(cliErrorHint("claude's answer does not match the expected format: author missing")).toBeNull();
    expect(cliErrorHint("claude returned non-JSON output: Welcome")).toBeNull();
  });
});

describe("evaluationView", () => {
  it("is never run without a summary", () => {
    expect(evaluationView({ summary: null })).toEqual({ phase: "never", summary: null });
  });

  it("shows the result as current only when the latest run is done", () => {
    const r = result();
    expect(evaluationView({ summary: done, result: r })).toEqual({ phase: "done", summary: done, current: r });
  });

  it("keeps a result left from an earlier run as previous while running or after a failure, never as current", () => {
    const r = result();
    expect(evaluationView({ summary: running, result: r })).toEqual({ phase: "running", summary: running, previous: r });
    expect(evaluationView({ summary: failed, result: r })).toEqual({ phase: "error", summary: failed, previous: r });
    expect(evaluationView({ summary: failed })).toEqual({ phase: "error", summary: failed });
  });

  it("is done without a current result when the stored result could not be read", () => {
    expect(evaluationView({ summary: done })).toEqual({ phase: "done", summary: done });
  });
});

describe("sortGapsBySeverity", () => {
  it("orders critical, major, minor and keeps the evaluator's order within a severity", () => {
    const gaps = [
      { title: "a", severity: "minor" as const },
      { title: "b", severity: "major" as const },
      { title: "c", severity: "critical" as const },
      { title: "d", severity: "major" as const },
    ];
    expect(sortGapsBySeverity(gaps).map((g) => g.title)).toEqual(["c", "b", "d", "a"]);
    expect(gaps[0].title).toBe("a");
  });
});

describe("elapsedSeconds", () => {
  it("counts whole seconds since the start, never below zero", () => {
    const start = Date.parse(startedAt);
    expect(elapsedSeconds(startedAt, start + 61_900)).toBe(61);
    expect(elapsedSeconds(startedAt, start - 5_000)).toBe(0);
    expect(elapsedSeconds("not a date", start)).toBe(0);
  });

  it("calls a sonnet or haiku run long after three minutes (they take under one)", () => {
    for (const model of ["sonnet", "haiku", " Sonnet ", "sonnet[1m]"]) {
      expect(isTakingLong(179, model)).toBe(false);
      expect(isTakingLong(180, model)).toBe(true);
    }
  });

  it("gives opus (about 4-5 minutes), fable, full model names and unknown models six, within the 10-minute timeout", () => {
    for (const model of ["opus", "opus[1m]", "fable", "claude-sonnet-4-6", "claude-haiku-4-5", "my-model", undefined]) {
      expect(isTakingLong(359, model)).toBe(false);
      expect(isTakingLong(360, model)).toBe(true);
    }
  });

  it("caps the threshold at 60% of the CLI's timeout, so a short limit still gets the note before it strikes", () => {
    // A 5 min limit: opus's 6 min never comes, so the note shows from 3 min (60%).
    expect(isTakingLong(179, "opus", 300_000)).toBe(false);
    expect(isTakingLong(180, "opus", 300_000)).toBe(true);
    // A 2 min limit: sonnet's 3 min becomes 72 s.
    expect(isTakingLong(71, "sonnet", 120_000)).toBe(false);
    expect(isTakingLong(72, "sonnet", 120_000)).toBe(true);
    // A long limit leaves the model's own threshold.
    expect(isTakingLong(359, "opus", 600_000)).toBe(false);
    expect(isTakingLong(360, "opus", 600_000)).toBe(true);
  });
});

describe("isFastModel", () => {
  it("is true for the sonnet and haiku aliases only", () => {
    for (const m of ["sonnet", "haiku", " Sonnet ", "sonnet[1m]"]) expect(isFastModel(m)).toBe(true);
    for (const m of ["opus", "fable", "claude-sonnet-4-6", undefined]) expect(isFastModel(m)).toBe(false);
  });
});

describe("dimensionRows", () => {
  it("lists the scored dimensions in rubric order with their labels", () => {
    const r = result();
    const rows = dimensionRows({ dimensions: [...r.dimensions].reverse() });
    expect(rows.map((d) => d.label)).toEqual(DIMENSIONS.map((d) => d.label));
    // Saved before shortcomings were asked for: none to list.
    expect(rows[0]).toEqual({
      id: "requirements",
      label: "Requirements & scope",
      score: 1,
      justification: "Why requirements.",
      shortcomings: [],
    });
  });

  it("carries each dimension's backed shortcomings", () => {
    const s = { what: "No fencing", basis: "kp-a", basisLabel: "Key point: A" };
    const rows = dimensionRows({
      dimensions: result().dimensions.map((d) => ({ ...d, shortcomings: d.id === "reliability" ? [s] : [] })),
    });
    expect(rows.find((d) => d.id === "reliability")?.shortcomings).toEqual([s]);
  });
});

describe("keyPointCoverage", () => {
  it("counts key point statuses", () => {
    expect(keyPointCoverage(result().keyPoints.map((k) => k.status))).toEqual({ covered: 1, partial: 1, missing: 1 });
    expect(keyPointCoverage([])).toEqual({ covered: 0, partial: 0, missing: 0 });
  });
});

describe("evaluatorModelOptions", () => {
  it("offers opus, sonnet and fable, plus the current model when it is something else", () => {
    expect(evaluatorModelOptions("opus")).toEqual(["opus", "sonnet", "fable"]);
    expect(evaluatorModelOptions("claude-sonnet-4-5")).toEqual(["opus", "sonnet", "fable", "claude-sonnet-4-5"]);
  });
});

describe("evaluatorModelHint", () => {
  it("says what to expect of each offered model", () => {
    expect(evaluatorModelHint("opus")).toMatch(/deep/i);
    expect(evaluatorModelHint("opus")).toMatch(/few minutes/);
    expect(evaluatorModelHint("sonnet")).toMatch(/under a minute/);
    expect(evaluatorModelHint("fable")).toMatch(/alternative model/i);
    expect(evaluatorModelHint("claude-sonnet-4-5")).toMatch(/settings\.json/);
  });
});
