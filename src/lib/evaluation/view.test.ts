import { describe, expect, it } from "vitest";
import type { EvaluationSummary } from "@/lib/attempts/types";
import { evaluationResult as result } from "./__fixtures__/evaluation-result";
import { DIMENSIONS } from "./types";
import {
  dimensionRows,
  elapsedSeconds,
  evaluationView,
  evaluatorModelOptions,
  isStaleRun,
  isTakingLong,
  keyPointCoverage,
  sortGapsBySeverity,
} from "./view";

describe("isStaleRun", () => {
  it("is a run still marked running 10 minutes after it started", () => {
    const start = Date.parse("2026-12-18T10:00:00.000Z");
    const summary: EvaluationSummary = { status: "running", startedAt: "2026-12-18T10:00:00.000Z" };
    expect(isStaleRun(summary, start + 10 * 60_000 - 1)).toBe(false);
    expect(isStaleRun(summary, start + 10 * 60_000)).toBe(true);
    expect(isStaleRun({ ...summary, status: "done" }, start + 60 * 60_000)).toBe(false);
    expect(isStaleRun({ status: "running", startedAt: "garbled" }, start)).toBe(true);
  });
});

const startedAt = "2026-12-18T10:00:00.000Z";
const running: EvaluationSummary = { status: "running", startedAt };
const failed: EvaluationSummary = { status: "error", startedAt, finishedAt: "2026-12-18T10:01:00.000Z", error: "boom" };
const done: EvaluationSummary = { status: "done", startedAt, finishedAt: "2026-12-18T10:02:00.000Z", score: 64, verdict: "hire" };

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

  it("calls a run long after five minutes", () => {
    expect(isTakingLong(299)).toBe(false);
    expect(isTakingLong(300)).toBe(true);
  });
});

describe("dimensionRows", () => {
  it("lists the scored dimensions in rubric order with their labels", () => {
    const r = result();
    const rows = dimensionRows({ dimensions: [...r.dimensions].reverse() });
    expect(rows.map((d) => d.label)).toEqual(DIMENSIONS.map((d) => d.label));
    expect(rows[0]).toEqual({ id: "requirements", label: "Requirements & scope", score: 1, justification: "Why requirements." });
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
