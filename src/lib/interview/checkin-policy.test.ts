import { describe, expect, it } from "vitest";
import { CHECK_IN_INTERVALS, CHECK_IN_TICK_MS, MAX_FAILED_CHECK_INS, shouldCheckIn, type CheckInInput } from "./checkin-policy";

const MIN = 60_000;
const openedAt = 1_000_000;

/** Every condition holds: occasional, opened 10 minutes ago, nothing said for 7, the work changed. */
const passing: CheckInInput = {
  now: openedAt + 10 * MIN,
  frequency: "occasional",
  openedAt,
  lastInterviewerAt: openedAt + 3 * MIN,
  lastCheckInAt: null,
  signature: "after",
  lastCheckInSignature: "before",
  pending: false,
  paused: false,
  visible: true,
  composing: false,
  available: true,
  failedCheckIns: 0,
};

describe("shouldCheckIn", () => {
  it("checks in when every condition holds", () => {
    expect(shouldCheckIn(passing)).toBe(true);
  });

  it.each<[string, Partial<CheckInInput>]>([
    ["the setting is off", { frequency: "off" }],
    ["a turn is pending", { pending: true }],
    ["the attempt is paused", { paused: true }],
    ["the tab is hidden", { visible: false }],
    ["the candidate is typing", { composing: true }],
    ["the interviewer is unavailable", { available: false }],
  ])("stays quiet when %s", (_, change) => {
    expect(shouldCheckIn({ ...passing, ...change })).toBe(false);
  });

  it("waits the first interval after the attempt was opened in this tab", () => {
    const { firstAfterMs } = CHECK_IN_INTERVALS.occasional;
    const fresh = { ...passing, lastInterviewerAt: null };
    expect(shouldCheckIn({ ...fresh, now: openedAt + firstAfterMs - 1 })).toBe(false);
    expect(shouldCheckIn({ ...fresh, now: openedAt + firstAfterMs })).toBe(true);
  });

  it("leaves a gap after the last interviewer message", () => {
    const { gapMs } = CHECK_IN_INTERVALS.occasional;
    const now = passing.now;
    expect(shouldCheckIn({ ...passing, lastInterviewerAt: now - gapMs + 1 })).toBe(false);
    expect(shouldCheckIn({ ...passing, lastInterviewerAt: now - gapMs })).toBe(true);
  });

  it("leaves a gap after the last check-in, even one that said nothing", () => {
    const { gapMs } = CHECK_IN_INTERVALS.occasional;
    const now = passing.now;
    expect(shouldCheckIn({ ...passing, lastInterviewerAt: null, lastCheckInAt: now - gapMs + 1 })).toBe(false);
    expect(shouldCheckIn({ ...passing, lastInterviewerAt: null, lastCheckInAt: now - gapMs })).toBe(true);
  });

  it("stays quiet when the work hasn't changed since the last check-in", () => {
    expect(shouldCheckIn({ ...passing, signature: "same", lastCheckInSignature: "same" })).toBe(false);
  });

  it("checks in after the interviewer's own unanswered question once the candidate kept working, after the usual gap", () => {
    // The interviewer asked something (its reply read the work as "asked"); the candidate worked on instead of answering.
    const asked = { ...passing, lastInterviewerAt: passing.now - CHECK_IN_INTERVALS.occasional.gapMs, lastCheckInSignature: "asked" };
    expect(shouldCheckIn({ ...asked, signature: "worked on" })).toBe(true);
    // Nothing new since that question: silent, as before.
    expect(shouldCheckIn({ ...asked, signature: "asked" })).toBe(false);
    // And never sooner than the gap after it.
    expect(shouldCheckIn({ ...asked, signature: "worked on", lastInterviewerAt: passing.now - 60_000 })).toBe(false);
  });

  it("stops after two failed check-ins in a row", () => {
    expect(MAX_FAILED_CHECK_INS).toBe(2);
    expect(shouldCheckIn({ ...passing, failedCheckIns: 1 })).toBe(true);
    expect(shouldCheckIn({ ...passing, failedCheckIns: 2 })).toBe(false);
    expect(shouldCheckIn({ ...passing, failedCheckIns: 3 })).toBe(false);
  });

  it("checks in sooner and more often when frequent", () => {
    const { occasional, frequent } = CHECK_IN_INTERVALS;
    expect(frequent.firstAfterMs).toBeLessThan(occasional.firstAfterMs);
    expect(frequent.gapMs).toBeLessThan(occasional.gapMs);
    // Opened 2.5 minutes ago with nothing said yet: too soon for occasional, fine for frequent.
    const early = { ...passing, now: openedAt + 2.5 * MIN, lastInterviewerAt: null };
    expect(shouldCheckIn({ ...early, frequency: "occasional" })).toBe(false);
    expect(shouldCheckIn({ ...early, frequency: "frequent" })).toBe(true);
  });

  it("uses the fixed intervals", () => {
    expect(CHECK_IN_TICK_MS).toBe(30_000);
    expect(CHECK_IN_INTERVALS).toEqual({
      occasional: { firstAfterMs: 180_000, gapMs: 360_000 },
      frequent: { firstAfterMs: 120_000, gapMs: 180_000 },
    });
  });
});
