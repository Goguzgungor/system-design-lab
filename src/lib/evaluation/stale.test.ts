import { describe, expect, it } from "vitest";
import type { EvaluationSummary } from "@/lib/attempts/types";
import { isStaleRun } from "./stale";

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
