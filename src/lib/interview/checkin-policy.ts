import type { CheckInFrequency } from "./types";

/** How often the workspace asks whether the interviewer should check in. */
export const CHECK_IN_TICK_MS = 30_000;

/**
 * For each frequency: how long after the attempt is opened in a tab the first check-in may come, and the
 * least time since the interviewer last spoke (or last looked, saying nothing) before the next one.
 */
export const CHECK_IN_INTERVALS: Record<Exclude<CheckInFrequency, "off">, { firstAfterMs: number; gapMs: number }> = {
  occasional: { firstAfterMs: 180_000, gapMs: 360_000 },
  frequent: { firstAfterMs: 120_000, gapMs: 180_000 },
};

/** Check-ins stop after this many failures in a row, until a turn succeeds: no stream of errors. */
export const MAX_FAILED_CHECK_INS = 2;

export interface CheckInInput {
  now: number;
  frequency: CheckInFrequency;
  /** When the attempt was opened in this tab. */
  openedAt: number;
  /** When the interviewer last said something (a reply, a check-in, an authored answer). */
  lastInterviewerAt: number | null;
  /** When this tab last asked for a check-in, whether or not the interviewer spoke. */
  lastCheckInAt: number | null;
  /** The work as it is now (see `workSignature`) and as the interviewer last read it (every turn reads it). */
  signature: string;
  lastCheckInSignature: string | null;
  /** An interviewer turn is running, or the candidate's own request is on its way. */
  pending: boolean;
  /** The candidate paused the attempt. */
  paused: boolean;
  /** The tab is in view. */
  visible: boolean;
  /** The candidate is writing a message. */
  composing: boolean;
  /** The interviewer can run (the CLI is there). */
  available: boolean;
  /** Check-ins that failed in a row, since the last turn that succeeded. */
  failedCheckIns: number;
}

/**
 * Whether the interviewer should take a look at the work now. Only while the candidate is working in
 * view and not talking, never sooner than the interval after opening or after the interviewer last
 * spoke or looked, and only when the work changed since that look. Pure: the workspace asks every tick.
 *
 * A question of the interviewer's still waiting for an answer doesn't hold a check-in back: a candidate
 * who keeps working instead of answering gets a check-in about that new work (the server skips it when
 * nothing was written, changed or removed since the interviewer's last message; see runner.ts).
 */
export function shouldCheckIn(input: CheckInInput): boolean {
  if (input.frequency === "off") return false;
  if (input.pending || input.paused || !input.visible || input.composing || !input.available) return false;
  if (input.failedCheckIns >= MAX_FAILED_CHECK_INS) return false;
  if (input.signature === input.lastCheckInSignature) return false;
  const { firstAfterMs, gapMs } = CHECK_IN_INTERVALS[input.frequency];
  if (input.now - input.openedAt < firstAfterMs) return false;
  const lastSpoke = Math.max(input.lastInterviewerAt ?? -Infinity, input.lastCheckInAt ?? -Infinity);
  return input.now - lastSpoke >= gapMs;
}
