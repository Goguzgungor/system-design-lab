/**
 * The workspace's side panel is split between the interview (above) and the notes (below). The split is
 * the interview's share of the panel's height, in percent; the notes can also be collapsed to their tab
 * strip, giving the interview the whole height. Both are kept in localStorage.
 */
export interface SideSplit {
  /**
   * The interview's share of the panel's height the candidate chose, in percent (the notes get the
   * rest); null until they choose one, for the default (see `interviewShare`).
   */
  interview: number | null;
  /** The notes show only their tab strip. */
  notesCollapsed: boolean;
}

export const SIDE_SPLIT_KEY = "sdl:workspace-side-split";

/**
 * The conversation is the main thing to do there, so it gets most of the height: its share holds the
 * clarifying questions and the composer too. The notes keep room for several lines.
 */
export const DEFAULT_INTERVIEW_SHARE = 68;

/** No share chosen (so a later default applies too) and the notes shown. */
export const DEFAULT_SIDE_SPLIT: SideSplit = { interview: null, notesCollapsed: false };

/** The interview's share for `split`: the one chosen, or the default. */
export const interviewShare = (split: SideSplit): number => split.interview ?? DEFAULT_INTERVIEW_SHARE;

/** The interview's least height: its heading, the chips and the composer, and a few lines of conversation. */
export const INTERVIEW_MIN_HEIGHT = 320;
/** The notes' least height when shown: their tabs and a few lines of text. */
export const NOTES_MIN_HEIGHT = 140;

/** What an arrow key moves the divider by, in percent of the panel's height; a page key moves twice as far. */
export const SPLIT_STEP = 5;

/** Bounds used before the panel is measured. */
const UNMEASURED_BOUNDS = { min: 35, max: 85 };

/** Without a share when none was chosen: collapsing the notes doesn't fix today's default. */
export function serializeSideSplit(split: SideSplit): string {
  return JSON.stringify(split.interview === null ? { notesCollapsed: split.notesCollapsed } : split);
}

/** The split kept in storage; the default for nothing, or for anything that isn't a split. */
export function parseSideSplit(raw: string | null): SideSplit {
  if (!raw) return DEFAULT_SIDE_SPLIT;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return DEFAULT_SIDE_SPLIT;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return DEFAULT_SIDE_SPLIT;
  const { interview, notesCollapsed } = value as Record<string, unknown>;
  const chosen = interview !== undefined && interview !== null;
  if (chosen && (typeof interview !== "number" || !Number.isFinite(interview) || interview < 0 || interview > 100)) {
    return DEFAULT_SIDE_SPLIT;
  }
  if (notesCollapsed !== undefined && typeof notesCollapsed !== "boolean") return DEFAULT_SIDE_SPLIT;
  return { interview: chosen ? (interview as number) : null, notesCollapsed: notesCollapsed ?? false };
}

/**
 * The interview's least and greatest share of a panel `height` px tall, so that neither the interview nor
 * the notes go below their least height. When both can't fit, the interview keeps its own.
 */
export function splitBounds(height: number): { min: number; max: number } {
  if (!(height > 0)) return UNMEASURED_BOUNDS;
  const min = Math.min(100, (INTERVIEW_MIN_HEIGHT / height) * 100);
  const max = Math.max(min, 100 - (NOTES_MIN_HEIGHT / height) * 100);
  return { min, max };
}

/** `share` kept within the bounds for a panel `height` px tall. */
export function clampSplit(share: number, height: number): number {
  const { min, max } = splitBounds(height);
  return Math.min(max, Math.max(min, share));
}

/**
 * The interview's share after `key` on the divider: up and down move it a step (a page key two), Home
 * and End to the bounds. Null for any other key.
 */
export function splitAfterKey(share: number, key: string, height: number): number | null {
  const { min, max } = splitBounds(height);
  const moves: Record<string, number> = {
    ArrowUp: share - SPLIT_STEP,
    ArrowDown: share + SPLIT_STEP,
    PageUp: share - 2 * SPLIT_STEP,
    PageDown: share + 2 * SPLIT_STEP,
    Home: min,
    End: max,
  };
  return Object.hasOwn(moves, key) ? clampSplit(moves[key], height) : null;
}
