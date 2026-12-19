/**
 * Where the canvas assistant leaves the view after its work (framework-free), as Excalidraw's zoom and
 * scroll: a point of the scene shows at (scene + scroll) × zoom CSS pixels from the canvas's corner.
 *
 * - After Tidy up, the graph is fitted, but never below 50%: a bigger graph shows from its top-left
 *   corner (where a left-to-right flow starts) rather than shrinking out of reach.
 * - After Find gaps, the view goes to a "?" note at a readable zoom (90% to 100%).
 */

import { union, type Bounds } from "./geometry";

/** The canvas in CSS pixels, and the room Excalidraw's own UI takes along each edge. */
export interface Viewport {
  width: number;
  height: number;
  inset: { top: number; right: number; bottom: number; left: number };
}

export interface View {
  zoom: number;
  scrollX: number;
  scrollY: number;
}

/** The least zoom Tidy up fits a graph at: its labels (16–20 units) still read at 8–10 px. */
export const TIDY_MIN_ZOOM = 0.5;
/** The least zoom a "?" note is shown at: its 16-unit text reads at 14 px or more. */
export const NOTE_MIN_ZOOM = 0.9;
/** Neither ever zooms in past 100%. */
export const MAX_ZOOM = 1;
/** Share of the room a fitted graph fills. */
const FIT_SHARE = 0.9;
/** Room (CSS px) kept between the room's edge and a graph shown from its start. */
const START_MARGIN = 24;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** The part of the canvas Excalidraw's UI leaves free, in CSS px. */
function roomOf({ width, height, inset }: Viewport) {
  return { left: inset.left, top: inset.top, width: width - inset.left - inset.right, height: height - inset.top - inset.bottom };
}

/** The scroll that puts a scene span [min, max] in the middle of the room's span [start, start + size]. */
const centred = (min: number, max: number, start: number, size: number, zoom: number) => (start + size / 2) / zoom - (min + max) / 2;

/**
 * The view after Tidy up: the graph fitted (zoomed out only as far as it needs, never in past 100%),
 * but never below TIDY_MIN_ZOOM. Along a side where it still does not fit, it starts a small margin from
 * the room's top or left edge; along a side where it fits, it is centred.
 */
export function tidyView(bounds: Bounds, viewport: Viewport): View {
  const room = roomOf(viewport);
  const [width, height] = [Math.max(1, bounds.maxX - bounds.minX), Math.max(1, bounds.maxY - bounds.minY)];
  const fits = Math.min(room.width / width, room.height / height) * FIT_SHARE;
  const zoom = clamp(fits, TIDY_MIN_ZOOM, MAX_ZOOM);
  const axis = (min: number, max: number, start: number, size: number) =>
    (max - min) * zoom <= size * FIT_SHARE ? centred(min, max, start, size, zoom) : (start + START_MARGIN) / zoom - min;
  return {
    zoom,
    scrollX: axis(bounds.minX, bounds.maxX, room.left, room.width),
    scrollY: axis(bounds.minY, bounds.maxY, room.top, room.height),
  };
}

/**
 * The view that shows a "?" note: the zoom kept between NOTE_MIN_ZOOM and 100%, with the note in the
 * middle of the room, together with the shape it is about when both fit.
 */
export function noteView(note: Bounds, viewport: Viewport, zoomNow: number, anchor?: Bounds | null): View {
  const room = roomOf(viewport);
  const zoom = clamp(zoomNow, NOTE_MIN_ZOOM, MAX_ZOOM);
  const both = anchor ? union([note, anchor]) : note;
  const fitsBoth = (both.maxX - both.minX) * zoom <= room.width * FIT_SHARE && (both.maxY - both.minY) * zoom <= room.height * FIT_SHARE;
  const shown = fitsBoth ? both : note;
  return {
    zoom,
    scrollX: centred(shown.minX, shown.maxX, room.left, room.width, zoom),
    scrollY: centred(shown.minY, shown.maxY, room.top, room.height, zoom),
  };
}

/** The note after the one at `current` among `count`, wrapping round; the first when `current` is gone. */
export function nextNoteIndex(current: number, count: number): number {
  if (current < 0 || current >= count - 1) return 0;
  return current + 1;
}
