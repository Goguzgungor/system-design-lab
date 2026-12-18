import { LABEL_FONT_SIZE, layoutGraph, type Direction } from "@/lib/canvas/layout";
import type { Graph } from "@/lib/content/schema";

/** Padding exportToSvg adds around the drawing, per side. */
export const EXPORT_PADDING = 16;

/** Inline, labels never render smaller than this: below it the drawing scrolls sideways instead. */
const MIN_LABEL_PX = 11;
/** The graph's own direction is kept while its labels render at least this large. */
const COMFORTABLE_LABEL_PX = 12;

export const INLINE_MIN_SCALE = MIN_LABEL_PX / LABEL_FONT_SIZE;

export interface Size {
  width: number;
  height: number;
}

/** Size of the exported drawing in each direction. */
export function drawingSizes(graph: Graph): Record<Direction, Size> {
  const size = (direction: Direction) => {
    const { width, height } = layoutGraph(graph, { direction });
    return { width: width + 2 * EXPORT_PADDING, height: height + 2 * EXPORT_PADDING };
  };
  return { LR: size("LR"), TB: size("TB") };
}

/**
 * Direction for the inline drawing in a column `available` px wide: the graph's own while its
 * labels stay comfortable, otherwise the other direction if that drawing is narrower (a wide LR
 * graph usually is, top-to-bottom).
 */
export function inlineDirection(own: Direction, sizes: Record<Direction, Size>, available: number): Direction {
  if (sizes[own].width * (COMFORTABLE_LABEL_PX / LABEL_FONT_SIZE) <= available) return own;
  const other: Direction = own === "LR" ? "TB" : "LR";
  return sizes[other].width < sizes[own].width ? other : own;
}

/** Scale of a drawing `width` px wide in a column `available` px wide: fit, but never below the minimum. */
export function inlineScale(width: number, available: number): { scale: number; scrolls: boolean } {
  const fit = Math.min(1, available / width);
  return { scale: Math.max(fit, INLINE_MIN_SCALE), scrolls: fit < INLINE_MIN_SCALE };
}

/** Scale at which a drawing fits inside a box. */
export function fitScale(drawing: Size, box: Size): number {
  return Math.min(box.width / drawing.width, box.height / drawing.height);
}

/**
 * How much larger the other direction must show a drawing before it replaces the current one.
 * Measured against the current direction, so a pane resized around the tie keeps its drawing.
 */
const SWITCH_GAIN = 1.15;

/**
 * Direction for a drawing shown fitted in a box (a pane that pans and zooms): the current one,
 * unless the other direction comes out clearly larger, as a wide left-to-right graph does in a
 * narrow, tall pane. Start from the graph's own direction, which its author chose.
 */
export function directionForBox(current: Direction, sizes: Record<Direction, Size>, box: Size): Direction {
  const other: Direction = current === "LR" ? "TB" : "LR";
  return fitScale(sizes[other], box) > fitScale(sizes[current], box) * SWITCH_GAIN ? other : current;
}
