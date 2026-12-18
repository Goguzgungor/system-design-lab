import { describe, expect, it } from "vitest";
import { formatDateTime, formatDuration, formatElapsedSeconds, formatRelativeTime, isOverTimeLimit } from "./format";

const now = new Date(2026, 11, 18, 14, 0, 0).getTime();
const ago = (ms: number) => new Date(now - ms).toISOString();
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

describe("formatRelativeTime", () => {
  it("says just now for the last minute and for small clock skew", () => {
    expect(formatRelativeTime(ago(20_000), now)).toBe("just now");
    expect(formatRelativeTime(ago(-5_000), now)).toBe("just now");
  });

  it("uses minutes, hours and days for the last week", () => {
    expect(formatRelativeTime(ago(5 * MIN), now)).toBe("5m ago");
    expect(formatRelativeTime(ago(3 * HOUR + 20 * MIN), now)).toBe("3h ago");
    expect(formatRelativeTime(ago(2 * DAY), now)).toBe("2d ago");
  });

  it("falls back to a short date after a week, with the year only when it differs", () => {
    expect(formatRelativeTime(new Date(2026, 11, 8, 9, 0).toISOString(), now)).toBe("Dec 8");
    expect(formatRelativeTime(new Date(2025, 10, 3, 9, 0).toISOString(), now)).toBe("Nov 3, 2025");
  });
});

describe("formatDateTime", () => {
  it("formats an absolute local date and 24-hour time", () => {
    expect(formatDateTime(new Date(2026, 11, 18, 14, 5).toISOString())).toBe("Dec 18, 2026, 14:05");
  });
});

describe("formatDuration", () => {
  it("formats elapsed seconds as whole minutes", () => {
    expect(formatDuration(0)).toBe("0 min");
    expect(formatDuration(45)).toBe("<1 min");
    expect(formatDuration(754)).toBe("12 min");
    expect(formatDuration(3900)).toBe("65 min");
  });
});

describe("isOverTimeLimit", () => {
  it("is over once elapsed time passes the limit, to the second", () => {
    expect(isOverTimeLimit(35 * 60, 35)).toBe(false);
    expect(isOverTimeLimit(35 * 60 + 1, 35)).toBe(true);
    expect(isOverTimeLimit(0, 35)).toBe(false);
  });
});

describe("formatElapsedSeconds", () => {
  it("formats a running time in seconds, then minutes and seconds", () => {
    expect(formatElapsedSeconds(0)).toBe("0 s");
    expect(formatElapsedSeconds(59)).toBe("59 s");
    expect(formatElapsedSeconds(60)).toBe("1 min 0 s");
    expect(formatElapsedSeconds(125)).toBe("2 min 5 s");
    expect(formatElapsedSeconds(3725)).toBe("62 min 5 s");
  });
});
