/** Interview timer logic (framework-free): a pausable stopwatch and the countdown shown against the limit. */

export type PauseReason = "user" | "hidden";

export interface Stopwatch {
  /** Whole seconds counted so far. */
  elapsedSeconds(): number;
  readonly running: boolean;
  pause(reason: PauseReason): void;
  resume(reason: PauseReason): void;
  isPausedBy(reason: PauseReason): boolean;
  /** Moves the count forward to `seconds` if it is behind (e.g. time restored from an unsaved draft). */
  raiseTo(seconds: number): void;
  /** Called when the stopwatch starts or stops. */
  subscribe(listener: () => void): () => void;
}

/** Counts up from `initialSeconds`; runs while no pause reason is active. `now` is in milliseconds. */
export function createStopwatch(
  initialSeconds: number,
  now: () => number,
  initialPauses: PauseReason[] = [],
): Stopwatch {
  const pauses = new Set<PauseReason>(initialPauses);
  let baseMs = initialSeconds * 1000;
  let startedAt: number | null = pauses.size === 0 ? now() : null;
  const listeners = new Set<() => void>();

  const elapsedMs = () => baseMs + (startedAt === null ? 0 : now() - startedAt);
  const notify = () => listeners.forEach((listener) => listener());

  return {
    elapsedSeconds: () => Math.floor(elapsedMs() / 1000),
    get running() {
      return startedAt !== null;
    },
    pause(reason) {
      if (pauses.has(reason)) return;
      pauses.add(reason);
      if (startedAt === null) return;
      baseMs = elapsedMs();
      startedAt = null;
      notify();
    },
    resume(reason) {
      if (!pauses.delete(reason) || pauses.size > 0) return;
      startedAt = now();
      notify();
    },
    isPausedBy: (reason) => pauses.has(reason),
    raiseTo(seconds) {
      const behindMs = seconds * 1000 - elapsedMs();
      if (behindMs > 0) baseMs += behindMs;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** "0:00", "45:00", "1:01:01". */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  const seconds = String(s % 60).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
}

export const WARNING_SECONDS = 5 * 60;

export interface Countdown {
  /** Seconds left, or seconds over the limit when `tone` is "over". */
  seconds: number;
  tone: "normal" | "warning" | "over";
}

export function countdown(elapsedSeconds: number, timeLimitMinutes: number): Countdown {
  const left = timeLimitMinutes * 60 - elapsedSeconds;
  if (left < 0) return { seconds: -left, tone: "over" };
  return { seconds: left, tone: left <= WARNING_SECONDS ? "warning" : "normal" };
}

export type TimerCue = "five-minutes-left" | "time-up";

/**
 * The cue due when the clock moved from `before` to `after` seconds: it crossed 5 minutes left, or the
 * limit (only the latter when one step crosses both). Null otherwise, so each cue is given once.
 */
export function timerCue(before: number, after: number, timeLimitMinutes: number): TimerCue | null {
  const limit = timeLimitMinutes * 60;
  const crossed = (at: number) => before < at && after >= at;
  if (crossed(limit)) return "time-up";
  if (crossed(limit - WARNING_SECONDS)) return "five-minutes-left";
  return null;
}
