import { describe, expect, it } from "vitest";
import { applyAttemptPatch, attemptPatch, type AttemptFields } from "./attempt-patch";

const base: AttemptFields = {
  notes: { requirements: "R", estimation: "", api: "", dataModel: "", deepDives: "" },
  revealedClarifications: [0],
  elapsedSeconds: 60,
};

describe("attemptPatch", () => {
  it("is null when nothing changed", () => {
    expect(attemptPatch(base, structuredClone(base))).toBeNull();
  });

  it("carries only the note sections that changed", () => {
    const next = { ...base, notes: { ...base.notes, api: "POST /links" } };
    expect(attemptPatch(base, next)).toEqual({ notes: { api: "POST /links" } });
  });

  it("carries clarifications and elapsed time only when they changed", () => {
    expect(attemptPatch(base, { ...base, elapsedSeconds: 75 })).toEqual({ elapsedSeconds: 75 });
    expect(attemptPatch(base, { ...base, revealedClarifications: [0, 1] })).toEqual({
      revealedClarifications: [0, 1],
    });
  });

  it("does not resend a section another tab may have changed since (only this tab's edits go out)", () => {
    // This tab never touched `estimation`; whatever the server has there now is left alone.
    const next = { ...base, notes: { ...base.notes, requirements: "R2" }, elapsedSeconds: 90 };
    const patch = attemptPatch(base, next);
    expect(patch?.notes).toEqual({ requirements: "R2" });
    expect(patch?.notes).not.toHaveProperty("estimation");
  });
});

describe("applyAttemptPatch", () => {
  it("moves the baseline to what was stored, so the next diff starts from there", () => {
    const next = { ...base, notes: { ...base.notes, api: "A" }, elapsedSeconds: 70 };
    const stored = applyAttemptPatch(base, attemptPatch(base, next)!);
    expect(stored).toEqual(next);
    expect(attemptPatch(stored, next)).toBeNull();
    // The input is not mutated.
    expect(base.notes.api).toBe("");
  });
});
