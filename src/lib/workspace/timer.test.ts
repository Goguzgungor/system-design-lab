import { describe, expect, it, vi } from "vitest";
import { countdown, createStopwatch, formatClock, timerCue } from "./timer";

function fakeClock(start = 1_000) {
  let t = start;
  return {
    now: () => t,
    advance: (ms: number) => {
      t += ms;
    },
  };
}

describe("createStopwatch", () => {
  it("counts up from the stored seconds", () => {
    const clock = fakeClock();
    const watch = createStopwatch(90, clock.now);
    expect(watch.elapsedSeconds()).toBe(90);
    clock.advance(2_500);
    expect(watch.elapsedSeconds()).toBe(92);
    expect(watch.running).toBe(true);
  });

  it("stops while paused and continues from there", () => {
    const clock = fakeClock();
    const watch = createStopwatch(0, clock.now);
    clock.advance(10_000);
    watch.pause("user");
    clock.advance(60_000);
    expect(watch.elapsedSeconds()).toBe(10);
    expect(watch.running).toBe(false);
    watch.resume("user");
    clock.advance(5_000);
    expect(watch.elapsedSeconds()).toBe(15);
  });

  it("runs only when every pause reason is cleared", () => {
    const clock = fakeClock();
    const watch = createStopwatch(0, clock.now);
    watch.pause("user");
    watch.pause("hidden");
    watch.resume("hidden");
    clock.advance(5_000);
    expect(watch.elapsedSeconds()).toBe(0);
    expect(watch.isPausedBy("user")).toBe(true);
    expect(watch.isPausedBy("hidden")).toBe(false);
    watch.resume("user");
    clock.advance(5_000);
    expect(watch.elapsedSeconds()).toBe(5);
  });

  it("can start paused", () => {
    const clock = fakeClock();
    const watch = createStopwatch(30, clock.now, ["hidden"]);
    clock.advance(5_000);
    expect(watch.elapsedSeconds()).toBe(30);
    watch.resume("hidden");
    clock.advance(5_000);
    expect(watch.elapsedSeconds()).toBe(35);
  });

  it("ignores repeated pauses and resumes, and notifies subscribers only on changes", () => {
    const clock = fakeClock();
    const watch = createStopwatch(0, clock.now);
    const listener = vi.fn();
    const unsubscribe = watch.subscribe(listener);
    watch.pause("user");
    clock.advance(3_000);
    watch.pause("user");
    expect(watch.elapsedSeconds()).toBe(0);
    watch.resume("user");
    watch.resume("user");
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
    watch.pause("user");
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("raiseTo moves the count forward to a later value, never back", () => {
    let t = 0;
    const watch = createStopwatch(100, () => t);
    t = 5000;
    watch.raiseTo(150);
    expect(watch.elapsedSeconds()).toBe(150);
    watch.raiseTo(120);
    expect(watch.elapsedSeconds()).toBe(150);
    t = 7000;
    expect(watch.elapsedSeconds()).toBe(152);
  });
});

describe("formatClock", () => {
  it("formats seconds as m:ss, and h:mm:ss from an hour", () => {
    expect(formatClock(0)).toBe("0:00");
    expect(formatClock(65)).toBe("1:05");
    expect(formatClock(45 * 60)).toBe("45:00");
    expect(formatClock(3600 + 61)).toBe("1:01:01");
  });
});

describe("countdown", () => {
  it("shows the time left against the limit", () => {
    expect(countdown(10 * 60, 45)).toEqual({ seconds: 35 * 60, tone: "normal" });
  });

  it("turns to warning at five minutes left", () => {
    expect(countdown(40 * 60 - 1, 45).tone).toBe("normal");
    expect(countdown(40 * 60, 45)).toEqual({ seconds: 5 * 60, tone: "warning" });
    expect(countdown(45 * 60, 45)).toEqual({ seconds: 0, tone: "warning" });
  });

  it("counts the overrun once the limit has passed", () => {
    expect(countdown(45 * 60 + 1, 45)).toEqual({ seconds: 1, tone: "over" });
    expect(countdown(50 * 60, 45)).toEqual({ seconds: 5 * 60, tone: "over" });
  });
});

describe("timerCue", () => {
  it("cues once when the clock crosses 5 minutes left, and once when time is up", () => {
    // 45-minute limit: 40:00 elapsed is 5 minutes left, 45:00 is the limit.
    expect(timerCue(2399, 2400, 45)).toBe("five-minutes-left");
    expect(timerCue(2400, 2401, 45)).toBeNull();
    expect(timerCue(2000, 2100, 45)).toBeNull();
    expect(timerCue(2699, 2700, 45)).toBe("time-up");
    expect(timerCue(2700, 2760, 45)).toBeNull();
  });

  it("gives only the later cue when one step crosses both (time restored from a draft)", () => {
    expect(timerCue(100, 3000, 45)).toBe("time-up");
  });

  it("gives no cue when the clock didn't move forward across a threshold", () => {
    expect(timerCue(2500, 2500, 45)).toBeNull();
    expect(timerCue(2800, 2000, 45)).toBeNull();
  });
});
