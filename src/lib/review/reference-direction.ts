import type { Direction } from "@/lib/canvas/layout";

export interface Size {
  width: number;
  height: number;
}

/**
 * How much larger the other direction must show the drawing before it replaces the graph's own
 * (which its author chose); also keeps the choice from flipping back and forth near the tie.
 */
const SWITCH_GAIN = 1.15;

/** Scale at which a drawing fits inside a box. */
export function fitScale(drawing: Size, box: Size): number {
  return Math.min(box.width / drawing.width, box.height / drawing.height);
}

/**
 * Direction in which to lay out a reference graph shown fitted in a box: its own, unless the other
 * direction's drawing comes out clearly larger (a wide left-to-right graph in a narrow, tall pane).
 */
export function directionForBox(own: Direction, sizes: Record<Direction, Size>, box: Size): Direction {
  const other: Direction = own === "LR" ? "TB" : "LR";
  return fitScale(sizes[other], box) > fitScale(sizes[own], box) * SWITCH_GAIN ? other : own;
}
