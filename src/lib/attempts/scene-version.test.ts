import { describe, expect, it } from "vitest";
import { nextSceneSavedAt, sceneSavedSince } from "./scene-version";

describe("sceneSavedSince", () => {
  it("compares save times; no stored time is never newer, any is newer than none seen", () => {
    expect(sceneSavedSince("2026-12-18T10:00:00.001Z", "2026-12-18T10:00:00.000Z")).toBe(true);
    expect(sceneSavedSince("2026-12-18T10:00:00.000Z", "2026-12-18T10:00:00.000Z")).toBe(false);
    expect(sceneSavedSince("2026-12-18T09:00:00.000Z", "2026-12-18T10:00:00.000Z")).toBe(false);
    expect(sceneSavedSince(undefined, null)).toBe(false);
    expect(sceneSavedSince(null, "2026-12-18T10:00:00.000Z")).toBe(false);
    expect(sceneSavedSince("2026-12-18T10:00:00.000Z", null)).toBe(true);
  });
});

describe("nextSceneSavedAt", () => {
  it("is now, or a millisecond after the previous save if the clock hasn't moved past it", () => {
    const now = Date.parse("2026-12-18T10:00:00.000Z");
    expect(nextSceneSavedAt(undefined, now)).toBe("2026-12-18T10:00:00.000Z");
    expect(nextSceneSavedAt("2026-12-18T09:59:59.000Z", now)).toBe("2026-12-18T10:00:00.000Z");
    expect(nextSceneSavedAt("2026-12-18T10:00:00.000Z", now)).toBe("2026-12-18T10:00:00.001Z");
    expect(nextSceneSavedAt("2026-12-18T10:00:05.000Z", now)).toBe("2026-12-18T10:00:05.001Z");
  });
});
