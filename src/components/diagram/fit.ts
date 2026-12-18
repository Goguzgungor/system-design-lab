import { LABEL_FONT_SIZE, layoutGraph, type Direction } from "@/lib/canvas/layout";
import type { Graph } from "@/lib/content/schema";

/** Padding exportToSvg adds around the drawing, per side. */
export const EXPORT_PADDING = 16;

/** Inline, labels never render smaller than this: below it the drawing scrolls sideways instead. */
export const MIN_LABEL_PX = 11;
/** The graph's own direction is kept while its labels render at least this large. */
const COMFORTABLE_LABEL_PX = 12;

export const INLINE_MIN_SCALE = MIN_LABEL_PX / LABEL_FONT_SIZE;

export interface Size {
  width: number;
  height: number;
}

/** A drawing's size, and how long its arrows are on average (0 without any). */
export interface DrawingSize extends Size {
  meanEdge: number;
}

function routeLength(route: { x: number; y: number }[]): number {
  return route.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - route[i].x, p.y - route[i].y), 0);
}

/** Size of the exported drawing in each direction. */
export function drawingSizes(graph: Graph): Record<Direction, DrawingSize> {
  const size = (direction: Direction) => {
    const { width, height, edges } = layoutGraph(graph, { direction });
    const meanEdge = edges.length ? edges.reduce((sum, route) => sum + routeLength(route), 0) / edges.length : 0;
    return { width: width + 2 * EXPORT_PADDING, height: height + 2 * EXPORT_PADDING, meanEdge };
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
 * How much larger the other direction must show a drawing before it replaces the authored one: a
 * box that is tall for a wide drawing (a side-by-side pane for a left-to-right graph) shows it
 * clearly larger top to bottom.
 */
const CLEARLY_LARGER = 1.25;
/** A drawing already turned stays turned while the other direction shows it this much larger. */
const STILL_LARGER = 1.1;

/**
 * Direction for a drawing shown in a box (a pane that pans and zooms), by the shape of the result:
 * the graph's own, which its author chose, unless the other direction shows the whole drawing
 * clearly larger in this box and its arrows are no longer on average (a re-layout can stretch
 * arrows across the drawing; it is measured, not assumed). A drawing `current`ly turned needs less
 * to stay turned, so resizing across the threshold does not turn it back and forth.
 */
export function directionForBox(
  own: Direction,
  sizes: Record<Direction, DrawingSize>,
  box: Size,
  current: Direction = own,
): Direction {
  const other: Direction = own === "LR" ? "TB" : "LR";
  const margin = current === other ? STILL_LARGER : CLEARLY_LARGER;
  const larger = fitScale(sizes[other], box) >= fitScale(sizes[own], box) * margin;
  return larger && sizes[other].meanEdge <= sizes[own].meanEdge ? other : own;
}
