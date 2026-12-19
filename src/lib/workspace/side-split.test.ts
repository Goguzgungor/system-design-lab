import { describe, expect, it } from "vitest";
import {
  DEFAULT_INTERVIEW_SHARE,
  DEFAULT_SIDE_SPLIT,
  INTERVIEW_MIN_HEIGHT,
  NOTES_MIN_HEIGHT,
  SPLIT_STEP,
  interviewShare,
  parseSideSplit,
  serializeSideSplit,
  splitAfterKey,
  splitBounds,
} from "./side-split";

describe("the side panel's split between the interview and the notes", () => {
  it("gives the interview 68% of the height, notes shown, by default: no share is chosen until the candidate picks one", () => {
    expect(DEFAULT_INTERVIEW_SHARE).toBe(68);
    expect(DEFAULT_SIDE_SPLIT).toEqual({ interview: null, notesCollapsed: false });
    expect(interviewShare(DEFAULT_SIDE_SPLIT)).toBe(68);
    expect(parseSideSplit(null)).toEqual(DEFAULT_SIDE_SPLIT);
  });

  it("reads back what it stored, storing no share when none was chosen", () => {
    const split = { interview: 72.5, notesCollapsed: true };
    expect(parseSideSplit(serializeSideSplit(split))).toEqual(split);
    const collapsedOnly = { interview: null, notesCollapsed: true };
    expect(serializeSideSplit(collapsedOnly)).toBe('{"notesCollapsed":true}');
    expect(parseSideSplit(serializeSideSplit(collapsedOnly))).toEqual(collapsedOnly);
  });

  it("keeps a share chosen under the earlier default", () => {
    const earlier = parseSideSplit('{"interview":60,"notesCollapsed":false}');
    expect(earlier).toEqual({ interview: 60, notesCollapsed: false });
    expect(interviewShare(earlier)).toBe(60);
  });

  it.each(["", "{", "[]", "null", '{"interview":"60"}', '{"interview":-5}', '{"interview":140}', '{"interview":60,"notesCollapsed":"yes"}'])(
    "falls back to the default for a stored value it can't use: %s",
    (raw) => {
      expect(parseSideSplit(raw)).toEqual(DEFAULT_SIDE_SPLIT);
    },
  );

  it("keeps a usable height for both: the interview and the notes never go below their minimums", () => {
    const { min, max } = splitBounds(800);
    expect(min).toBeCloseTo((INTERVIEW_MIN_HEIGHT / 800) * 100);
    expect(max).toBeCloseTo(100 - (NOTES_MIN_HEIGHT / 800) * 100);
    // A panel too short for both: the interview keeps its minimum first.
    const tight = splitBounds(INTERVIEW_MIN_HEIGHT + 40);
    expect(tight.min).toBe(tight.max);
    // Not measured yet: sensible bounds around the default.
    const unknown = splitBounds(0);
    expect(unknown.min).toBeLessThan(DEFAULT_INTERVIEW_SHARE);
    expect(unknown.max).toBeGreaterThan(DEFAULT_INTERVIEW_SHARE);
  });

  it("moves with the arrow keys, page keys, Home and End, within the bounds", () => {
    const { min, max } = splitBounds(800);
    expect(splitAfterKey(60, "ArrowDown", 800)).toBe(60 + SPLIT_STEP);
    expect(splitAfterKey(60, "ArrowUp", 800)).toBe(60 - SPLIT_STEP);
    expect(splitAfterKey(60, "PageDown", 800)).toBe(60 + 2 * SPLIT_STEP);
    expect(splitAfterKey(60, "PageUp", 800)).toBe(60 - 2 * SPLIT_STEP);
    expect(splitAfterKey(60, "Home", 800)).toBeCloseTo(min);
    expect(splitAfterKey(60, "End", 800)).toBeCloseTo(max);
    expect(splitAfterKey(max - 1, "ArrowDown", 800)).toBeCloseTo(max);
    expect(splitAfterKey(min + 1, "ArrowUp", 800)).toBeCloseTo(min);
    expect(splitAfterKey(60, "ArrowLeft", 800)).toBeNull();
    expect(splitAfterKey(60, "a", 800)).toBeNull();
    expect(splitAfterKey(60, "toString", 800)).toBeNull();
  });
});
