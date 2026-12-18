import { describe, expect, it } from "vitest";
import type { EvaluationOutcome, EvaluationSummary } from "@/lib/attempts/types";
import {
  DEAD_GRADING_ERROR,
  DEAD_RUN_ERROR,
  STALE_GRADING_ERROR,
  STALE_RUN_ERROR,
  STALE_RUN_GRACE_MS,
  deadRunError,
  lastOutcome,
  settledGrading,
  settledSummary,
  type RunContext,
} from "./stale";
import type { FollowUp, FollowUpGrading } from "./types";

const START = Date.parse("2026-12-18T10:00:00.000Z");
const ctx: RunContext = { bootId: "boot-b", now: START + 60_000, timeoutMs: 300_000 };
const running: EvaluationSummary = { status: "running", startedAt: "2026-12-18T10:00:00.000Z", bootId: "boot-b" };
const previous: EvaluationOutcome = { score: 72, verdict: "hire", model: "opus", finishedAt: "2026-12-18T09:00:00.000Z" };

describe("deadRunError", () => {
  it("is null for a run of this server process within the CLI's timeout", () => {
    expect(deadRunError(running, ctx)).toBeNull();
    expect(deadRunError(running, { ...ctx, now: START + 300_000 + STALE_RUN_GRACE_MS - 1 })).toBeNull();
  });

  it("says the server restarted for a run another process (or older code) started", () => {
    expect(deadRunError({ ...running, bootId: "boot-a" }, ctx)).toBe(DEAD_RUN_ERROR);
    expect(deadRunError({ status: "running", startedAt: running.startedAt }, ctx)).toBe(DEAD_RUN_ERROR);
  });

  it("gives up on a run of this process once the CLI's timeout (plus a grace) has passed", () => {
    expect(deadRunError(running, { ...ctx, now: START + 300_000 + STALE_RUN_GRACE_MS })).toBe(STALE_RUN_ERROR);
    // Derived from the configured timeout, not a fixed cutoff.
    expect(deadRunError(running, { ...ctx, now: START + 20 * 60_000, timeoutMs: 30 * 60_000 })).toBeNull();
    expect(deadRunError({ ...running, startedAt: "garbled" }, ctx)).toBe(STALE_RUN_ERROR);
  });

  it("is null for a finished or failed run", () => {
    expect(deadRunError({ ...running, status: "done" }, { ...ctx, bootId: "other" })).toBeNull();
    expect(deadRunError({ ...running, status: "error" }, { ...ctx, bootId: "other" })).toBeNull();
  });
});

describe("settledSummary", () => {
  it("reads a dead run as failed, keeping the last successful outcome", () => {
    const dead = { ...running, bootId: "boot-a", last: previous };
    expect(settledSummary(dead, ctx)).toEqual({
      status: "error",
      startedAt: running.startedAt,
      bootId: "boot-a",
      last: previous,
      error: DEAD_RUN_ERROR,
    });
  });

  it("leaves a live run and any other summary as it is", () => {
    expect(settledSummary(running, ctx)).toBe(running);
    const done: EvaluationSummary = { status: "done", startedAt: running.startedAt, score: 80 };
    expect(settledSummary(done, ctx)).toBe(done);
  });
});

describe("lastOutcome", () => {
  it("is the summary itself once its run is done", () => {
    expect(
      lastOutcome({ status: "done", startedAt: "s", finishedAt: "f", score: 80, verdict: "strong-hire", model: "sonnet" }),
    ).toEqual({ score: 80, verdict: "strong-hire", model: "sonnet", finishedAt: "f" });
  });

  it("is the carried outcome while a newer run is running or after it failed", () => {
    expect(lastOutcome({ ...running, last: previous })).toEqual(previous);
    expect(lastOutcome({ status: "error", startedAt: "s", error: "timed out", last: previous })).toEqual(previous);
  });

  it("is undefined without any successful run", () => {
    expect(lastOutcome(undefined)).toBeUndefined();
    expect(lastOutcome(running)).toBeUndefined();
    expect(lastOutcome({ status: "error", startedAt: "s" })).toBeUndefined();
    // A done summary missing its score (hand-edited) has no outcome to show.
    expect(lastOutcome({ status: "done", startedAt: "s" })).toBeUndefined();
  });

  it("keeps what a hand-edited done summary has", () => {
    expect(lastOutcome({ status: "done", startedAt: "s", score: 8 })).toEqual({ score: 8, finishedAt: "s" });
  });
});

describe("settledGrading", () => {
  const grading: FollowUpGrading = { status: "running", answer: "A", startedAt: "2026-12-18T10:00:00.000Z", bootId: "boot-b" };
  const followUp: FollowUp = { index: 0, question: "Q", grading };

  it("leaves a grading alone while this server process has its job", () => {
    expect(settledGrading(followUp, { hasJob: true, bootId: "boot-b" })).toBe(followUp);
  });

  it("reads a grading without a job as failed: the server restarted, or this one could not record its end", () => {
    expect(settledGrading({ ...followUp, grading: { ...grading, bootId: "boot-a" } }, { hasJob: false, bootId: "boot-b" }))
      .toEqual({ ...followUp, grading: { ...grading, bootId: "boot-a", status: "error", error: DEAD_GRADING_ERROR } });
    expect(settledGrading(followUp, { hasJob: false, bootId: "boot-b" })).toEqual({
      ...followUp,
      grading: { ...grading, status: "error", error: STALE_GRADING_ERROR },
    });
    const unstamped: FollowUpGrading = { status: "running", answer: "A", startedAt: grading.startedAt };
    expect(settledGrading({ ...followUp, grading: unstamped }, { hasJob: false, bootId: "boot-b" }).grading?.error).toBe(
      DEAD_GRADING_ERROR,
    );
  });

  it("leaves a failed grading and a follow-up without one alone", () => {
    const failed: FollowUp = { ...followUp, grading: { ...grading, status: "error", error: "boom" } };
    expect(settledGrading(failed, { hasJob: false, bootId: "boot-b" })).toBe(failed);
    const plain: FollowUp = { index: 1, question: "Q" };
    expect(settledGrading(plain, { hasJob: false, bootId: "boot-b" })).toBe(plain);
  });
});
